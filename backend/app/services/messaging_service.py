"""Service layer for messaging business logic and authorization enforcement."""

from typing import List, Optional
from fastapi import HTTPException, status
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from backend.app.core.logging import get_logger
from backend.app.models.enums import NotificationType, UserRole
from backend.app.models.pickup import Pickup
from backend.app.models.report import WasteReport
from backend.app.models.user import User
from backend.app.repositories.messaging_repository import MessagingRepository
from backend.app.schemas.messaging import (
    ConversationCreate,
    ConversationListResponse,
    ConversationSummary,
    MessageListResponse,
    MessageResponse,
    ParticipantResponse,
    UnreadMessageCountResponse,
)
from backend.app.services.notification_service import NotificationService

logger = get_logger(__name__)


class MessagingService:
    """Service handling conversation initiation, messaging permissions, and notifications."""

    @staticmethod
    def validate_conversation_permission(current_user: User, recipient: User) -> None:
        """Enforce strict role-based messaging policies."""
        if current_user.id == recipient.id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="You cannot start a conversation with yourself.",
            )

        if not recipient.is_active:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Target recipient user account is inactive.",
            )

        # ADMIN can contact anyone
        if current_user.role == UserRole.ADMIN:
            return

        # CITIZEN can contact COLLECTOR or ADMIN
        if current_user.role == UserRole.CITIZEN:
            if recipient.role not in (UserRole.COLLECTOR, UserRole.ADMIN):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Citizens can only contact Collectors or Administrators.",
                )
            return

        # COLLECTOR can contact CITIZEN or ADMIN
        if current_user.role == UserRole.COLLECTOR:
            if recipient.role not in (UserRole.CITIZEN, UserRole.ADMIN):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Collectors can only contact Citizens or Administrators.",
                )
            return

        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your account role is not permitted to initiate conversations.",
        )

    @staticmethod
    def list_user_conversations(
        db: Session,
        current_user: User,
        skip: int = 0,
        limit: int = 50,
    ) -> ConversationListResponse:
        """List all conversations where current_user is a participant."""
        safe_limit = min(max(1, limit), 100)
        conversations = MessagingRepository.get_user_conversations(
            db=db,
            user_id=current_user.id,
            skip=skip,
            limit=safe_limit,
        )
        conversation_ids = [conversation.id for conversation in conversations]
        last_messages = MessagingRepository.get_last_messages(db, conversation_ids)
        unread_counts = MessagingRepository.get_unread_counts(db, current_user.id)

        summaries: List[ConversationSummary] = []

        for conv in conversations:
            part_responses: List[ParticipantResponse] = []
            for p in conv.participants:
                part_responses.append(
                    ParticipantResponse(
                        user_id=p.user.id,
                        name=p.user.name,
                        role=p.user.role.value if hasattr(p.user.role, 'value') else str(p.user.role),
                        email=p.user.email,
                        last_read_at=p.last_read_at,
                    )
                )

            last_msg_resp: Optional[MessageResponse] = None
            last_msg = last_messages.get(conv.id)
            if last_msg:
                last_msg_resp = MessageResponse(
                    id=last_msg.id,
                    conversation_id=last_msg.conversation_id,
                    sender_id=last_msg.sender_id,
                    sender_name=last_msg.sender.name if last_msg.sender else "Unknown",
                    sender_role=last_msg.sender.role.value if last_msg.sender and hasattr(last_msg.sender.role, 'value') else "USER",
                    body=last_msg.body,
                    is_read=last_msg.is_read,
                    created_at=last_msg.created_at,
                )

            conv_unread = unread_counts.get(conv.id, 0)

            summaries.append(
                ConversationSummary(
                    id=conv.id,
                    entity_type=conv.entity_type,
                    entity_id=conv.entity_id,
                    title=conv.title,
                    created_at=conv.created_at,
                    updated_at=conv.updated_at,
                    participants=part_responses,
                    last_message=last_msg_resp,
                    unread_count=conv_unread,
                )
            )

        return ConversationListResponse(
            items=summaries,
            total=MessagingRepository.count_user_conversations(db, current_user.id),
            total_unread_messages=MessagingRepository.get_total_unread_messages_count(
                db=db,
                user_id=current_user.id,
            ),
        )

    @staticmethod
    def validate_entity_permission(
        db: Session,
        current_user: User,
        recipient: User,
        entity_type: Optional[str],
        entity_id: Optional[int],
    ) -> None:
        """Ensure linked report or pickup conversations only involve related users."""
        if entity_type == "report":
            report = db.get(WasteReport, entity_id)
            if not report:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Waste report not found.")
            participant_ids = {report.user_id, report.collector_id}
        elif entity_type == "pickup":
            pickup = db.get(Pickup, entity_id)
            if not pickup:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Pickup not found.")
            participant_ids = {pickup.user_id, pickup.collector_id}
        else:
            return

        for participant in (current_user, recipient):
            if participant.role != UserRole.ADMIN and participant.id not in participant_ids:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Only users related to the selected report or pickup may link this conversation.",
                )

    @staticmethod
    def get_or_create_conversation(
        db: Session, current_user: User, data: ConversationCreate
    ) -> ConversationSummary:
        """Find an existing direct conversation or create a new one with authorization checks."""
        recipient = db.query(User).filter(User.id == data.recipient_id).first()
        if not recipient:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Recipient user not found.",
            )

        MessagingService.validate_conversation_permission(current_user=current_user, recipient=recipient)
        MessagingService.validate_entity_permission(
            db=db,
            current_user=current_user,
            recipient=recipient,
            entity_type=data.entity_type,
            entity_id=data.entity_id,
        )

        # Check existing conversation
        existing = MessagingRepository.find_existing_direct_conversation(
            db=db,
            user1_id=current_user.id,
            user2_id=recipient.id,
            entity_type=data.entity_type,
            entity_id=data.entity_id,
        )

        conv = existing
        is_new_conversation = conv is None
        if conv is None:
            title = data.title or f"Chat with {recipient.name}"
            conv = MessagingRepository.create_conversation(
                db=db,
                participant_user_ids=[current_user.id, recipient.id],
                entity_type=data.entity_type,
                entity_id=data.entity_id,
                title=title,
            )

        # Send initial message if provided
        if is_new_conversation and data.initial_message and data.initial_message.strip():
            MessagingService.send_message(
                db=db,
                current_user=current_user,
                conversation_id=conv.id,
                body=data.initial_message.strip(),
            )

        # Re-fetch formatted summary
        convs = MessagingService.list_user_conversations(db=db, current_user=current_user)
        for s in convs.items:
            if s.id == conv.id:
                return s

        # Fallback return
        part_responses = [
            ParticipantResponse(
                user_id=p.user.id,
                name=p.user.name,
                role=p.user.role.value if hasattr(p.user.role, 'value') else str(p.user.role),
                email=p.user.email,
                last_read_at=p.last_read_at,
            )
            for p in conv.participants
        ]
        return ConversationSummary(
            id=conv.id,
            entity_type=conv.entity_type,
            entity_id=conv.entity_id,
            title=conv.title,
            created_at=conv.created_at,
            updated_at=conv.updated_at,
            participants=part_responses,
            last_message=None,
            unread_count=0,
        )

    @staticmethod
    def get_conversation_messages(
        db: Session,
        current_user: User,
        conversation_id: int,
        skip: int = 0,
        limit: int = 50,
        latest: bool = False,
    ) -> MessageListResponse:
        """Fetch paginated message history for a conversation after verifying participant access."""
        if not MessagingRepository.is_participant(db=db, conversation_id=conversation_id, user_id=current_user.id):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Conversation not found or access denied.",
            )

        messages, total = MessagingRepository.get_conversation_messages(
            db=db,
            conversation_id=conversation_id,
            skip=skip,
            limit=limit,
            latest=latest,
        )
        MessagingRepository.mark_messages_as_read(
            db=db,
            conversation_id=conversation_id,
            user_id=current_user.id,
            message_ids=[message.id for message in messages],
        )

        msg_items: List[MessageResponse] = []
        for m in messages:
            msg_items.append(
                MessageResponse(
                    id=m.id,
                    conversation_id=m.conversation_id,
                    sender_id=m.sender_id,
                    sender_name=m.sender.name if m.sender else "Unknown",
                    sender_role=m.sender.role.value if m.sender and hasattr(m.sender.role, 'value') else "USER",
                    body=m.body,
                    is_read=m.is_read,
                    created_at=m.created_at,
                )
            )

        return MessageListResponse(
            items=msg_items,
            total=total,
            skip=skip,
            limit=limit,
            has_more=(skip + len(messages)) < total,
            unread_count=MessagingRepository.get_unread_count_for_conversation(
                db=db,
                conversation_id=conversation_id,
                user_id=current_user.id,
            ),
        )

    @staticmethod
    def send_message(
        db: Session, current_user: User, conversation_id: int, body: str
    ) -> MessageResponse:
        """Send a message to an authorized conversation and trigger in-app notification for recipient(s)."""
        trimmed_body = body.strip()
        if not trimmed_body:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Message body cannot be empty.",
            )

        conv = MessagingRepository.get_conversation_by_id(db=db, conversation_id=conversation_id)
        if not conv or not MessagingRepository.is_participant(db=db, conversation_id=conversation_id, user_id=current_user.id):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Conversation not found or access denied.",
            )

        # Add message
        msg = MessagingRepository.add_message(
            db=db, conversation_id=conversation_id, sender_id=current_user.id, body=trimmed_body
        )

        # Notify other participants
        for p in conv.participants:
            if p.user_id != current_user.id:
                try:
                    NotificationService.create_notification(
                        db=db,
                        user_id=p.user_id,
                        actor_id=current_user.id,
                        notification_type=NotificationType.NEW_MESSAGE,
                        title=f"New Message from {current_user.name}",
                        message=f"{current_user.name}: {trimmed_body[:60]}{'...' if len(trimmed_body) > 60 else ''}",
                        entity_type="conversation",
                        entity_id=conversation_id,
                    )
                except SQLAlchemyError:
                    db.rollback()
                    logger.exception(
                        "Could not create message notification for user %s in conversation %s",
                        p.user_id,
                        conversation_id,
                    )

        return MessageResponse(
            id=msg.id,
            conversation_id=msg.conversation_id,
            sender_id=msg.sender_id,
            sender_name=current_user.name,
            sender_role=current_user.role.value if hasattr(current_user.role, 'value') else str(current_user.role),
            body=msg.body,
            is_read=msg.is_read,
            created_at=msg.created_at,
        )

    @staticmethod
    def mark_conversation_read(db: Session, current_user: User, conversation_id: int) -> dict:
        """Mark all messages as read for participant in conversation."""
        if not MessagingRepository.is_participant(db=db, conversation_id=conversation_id, user_id=current_user.id):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Conversation not found or access denied.",
            )

        marked_count = MessagingRepository.mark_as_read(db=db, conversation_id=conversation_id, user_id=current_user.id)
        return {"success": True, "marked_count": marked_count}

    @staticmethod
    def get_unread_count(db: Session, current_user: User) -> UnreadMessageCountResponse:
        """Get total unread message count across all conversations."""
        count = MessagingRepository.get_total_unread_messages_count(db=db, user_id=current_user.id)
        return UnreadMessageCountResponse(unread_count=count)
