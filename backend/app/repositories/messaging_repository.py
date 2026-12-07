"""Repository for messaging database operations."""

from datetime import datetime
from typing import Dict, List, Optional, Tuple
from sqlalchemy import func, select
from sqlalchemy.orm import Session, aliased, joinedload, selectinload

from backend.app.models.messaging import Conversation, ConversationParticipant, Message
from backend.app.models.user import User


class MessagingRepository:
    """Encapsulates data access logic for conversations, participants, and messages."""

    @staticmethod
    def is_participant(db: Session, conversation_id: int, user_id: int) -> bool:
        """Check whether a user is a participant in the given conversation."""
        return (
            db.query(ConversationParticipant)
            .filter(
                ConversationParticipant.conversation_id == conversation_id,
                ConversationParticipant.user_id == user_id,
            )
            .first()
            is not None
        )

    @staticmethod
    def get_user_conversations(
        db: Session, user_id: int, skip: int = 0, limit: int = 50
    ) -> List[Conversation]:
        """Fetch a page of conversations for a user, newest activity first."""
        return (
            db.query(Conversation)
            .join(ConversationParticipant, ConversationParticipant.conversation_id == Conversation.id)
            .filter(ConversationParticipant.user_id == user_id)
            .options(
                selectinload(Conversation.participants).joinedload(ConversationParticipant.user),
            )
            .order_by(Conversation.updated_at.desc(), Conversation.id.desc())
            .offset(skip)
            .limit(limit)
            .all()
        )

    @staticmethod
    def count_user_conversations(db: Session, user_id: int) -> int:
        """Count conversations available to a user."""
        return (
            db.query(func.count(Conversation.id))
            .join(ConversationParticipant, ConversationParticipant.conversation_id == Conversation.id)
            .filter(ConversationParticipant.user_id == user_id)
            .scalar()
            or 0
        )

    @staticmethod
    def get_conversation_by_id(db: Session, conversation_id: int) -> Optional[Conversation]:
        """Retrieve a conversation by its primary ID."""
        return db.query(Conversation).filter(Conversation.id == conversation_id).first()

    @staticmethod
    def find_existing_direct_conversation(
        db: Session,
        user1_id: int,
        user2_id: int,
        entity_type: Optional[str] = None,
        entity_id: Optional[int] = None,
    ) -> Optional[Conversation]:
        """Find an existing conversation between two users with matching entity filter if provided."""
        other_participant = aliased(ConversationParticipant)
        query = (
            db.query(Conversation)
            .join(ConversationParticipant, ConversationParticipant.conversation_id == Conversation.id)
            .filter(
                ConversationParticipant.user_id == user1_id,
                select(1)
                .where(
                    other_participant.conversation_id == Conversation.id,
                    other_participant.user_id == user2_id,
                )
                .exists(),
            )
        )

        if entity_type is None and entity_id is None:
            query = query.filter(
                Conversation.entity_type.is_(None),
                Conversation.entity_id.is_(None),
            )
        else:
            query = query.filter(
                Conversation.entity_type == entity_type,
                Conversation.entity_id == entity_id,
            )

        return query.first()

    @staticmethod
    def create_conversation(
        db: Session,
        participant_user_ids: List[int],
        entity_type: Optional[str] = None,
        entity_id: Optional[int] = None,
        title: Optional[str] = None,
    ) -> Conversation:
        """Create a new conversation and attach participants."""
        now = datetime.utcnow()
        conv = Conversation(
            entity_type=entity_type,
            entity_id=entity_id,
            title=title,
            created_at=now,
            updated_at=now,
        )
        db.add(conv)
        db.flush()

        for u_id in set(participant_user_ids):
            part = ConversationParticipant(
                conversation_id=conv.id,
                user_id=u_id,
                joined_at=now,
                last_read_at=now,
            )
            db.add(part)

        db.commit()
        db.refresh(conv)
        return conv

    @staticmethod
    def get_conversation_messages(
        db: Session,
        conversation_id: int,
        skip: int = 0,
        limit: int = 50,
        latest: bool = False,
    ) -> Tuple[List[Message], int]:
        """Retrieve a stable chronological page, optionally counting back from newest."""
        query = db.query(Message).filter(Message.conversation_id == conversation_id)
        total = query.count()
        if latest:
            messages = (
                query.order_by(Message.created_at.desc(), Message.id.desc())
                .offset(skip)
                .limit(limit)
                .all()
            )
            messages.reverse()
        else:
            messages = (
                query.order_by(Message.created_at.asc(), Message.id.asc())
                .offset(skip)
                .limit(limit)
                .all()
            )
        return messages, total

    @staticmethod
    def get_last_messages(db: Session, conversation_ids: List[int]) -> Dict[int, Message]:
        """Fetch the newest message for each conversation in one query."""
        if not conversation_ids:
            return {}

        ranked_messages = (
            db.query(
                Message.id.label("message_id"),
                func.row_number()
                .over(
                    partition_by=Message.conversation_id,
                    order_by=(Message.created_at.desc(), Message.id.desc()),
                )
                .label("message_rank"),
            )
            .filter(Message.conversation_id.in_(conversation_ids))
            .subquery()
        )
        messages = (
            db.query(Message)
            .join(ranked_messages, ranked_messages.c.message_id == Message.id)
            .filter(ranked_messages.c.message_rank == 1)
            .options(joinedload(Message.sender))
            .all()
        )
        return {message.conversation_id: message for message in messages}

    @staticmethod
    def get_unread_counts(db: Session, user_id: int) -> Dict[int, int]:
        """Fetch unread message counts grouped by conversation in one query."""
        rows = (
            db.query(Message.conversation_id, func.count(Message.id))
            .join(
                ConversationParticipant,
                ConversationParticipant.conversation_id == Message.conversation_id,
            )
            .filter(
                ConversationParticipant.user_id == user_id,
                Message.sender_id != user_id,
                Message.is_read.is_(False),
            )
            .group_by(Message.conversation_id)
            .all()
        )
        return {conversation_id: count for conversation_id, count in rows}

    @staticmethod
    def add_message(db: Session, conversation_id: int, sender_id: int, body: str) -> Message:
        """Add a new text message to a conversation and update conversation timestamp."""
        now = datetime.utcnow()
        msg = Message(
            conversation_id=conversation_id,
            sender_id=sender_id,
            body=body,
            is_read=False,
            created_at=now,
        )
        db.add(msg)

        # Update conversation updated_at
        conv = db.query(Conversation).filter(Conversation.id == conversation_id).first()
        if conv:
            conv.updated_at = now

        db.commit()
        db.refresh(msg)
        return msg

    @staticmethod
    def mark_as_read(db: Session, conversation_id: int, user_id: int) -> int:
        """Mark unread messages in conversation as read for the user and update participant last_read_at."""
        now = datetime.utcnow()
        part = (
            db.query(ConversationParticipant)
            .filter(
                ConversationParticipant.conversation_id == conversation_id,
                ConversationParticipant.user_id == user_id,
            )
            .first()
        )
        if part:
            part.last_read_at = now

        # Mark unread messages sent by others in this conversation as read
        updated_rows = (
            db.query(Message)
            .filter(
                Message.conversation_id == conversation_id,
                Message.sender_id != user_id,
                Message.is_read == False,  # noqa: E712
            )
            .update({Message.is_read: True}, synchronize_session=False)
        )
        db.commit()
        return updated_rows

    @staticmethod
    def mark_messages_as_read(
        db: Session,
        conversation_id: int,
        user_id: int,
        message_ids: List[int],
    ) -> int:
        """Mark only the fetched message page as read for its participant."""
        if not message_ids:
            return 0

        now = datetime.utcnow()
        participant = (
            db.query(ConversationParticipant)
            .filter(
                ConversationParticipant.conversation_id == conversation_id,
                ConversationParticipant.user_id == user_id,
            )
            .first()
        )
        if participant:
            participant.last_read_at = max(participant.last_read_at, now)

        updated_rows = (
            db.query(Message)
            .filter(
                Message.id.in_(message_ids),
                Message.conversation_id == conversation_id,
                Message.sender_id != user_id,
                Message.is_read.is_(False),
            )
            .update({Message.is_read: True}, synchronize_session="fetch")
        )
        db.commit()
        return updated_rows

    @staticmethod
    def get_unread_count_for_conversation(db: Session, conversation_id: int, user_id: int) -> int:
        """Get unread message count for a single user in a conversation."""
        return (
            db.query(Message)
            .filter(
                Message.conversation_id == conversation_id,
                Message.sender_id != user_id,
                Message.is_read == False,  # noqa: E712
            )
            .count()
        )

    @staticmethod
    def get_total_unread_messages_count(db: Session, user_id: int) -> int:
        """Get total count of unread messages for a user across all their conversations."""
        return (
            db.query(func.count(Message.id))
            .join(
                ConversationParticipant,
                ConversationParticipant.conversation_id == Message.conversation_id,
            )
            .filter(
                ConversationParticipant.user_id == user_id,
                Message.sender_id != user_id,
                Message.is_read.is_(False),
            )
            .scalar()
            or 0
        )
