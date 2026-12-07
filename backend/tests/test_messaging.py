"""Comprehensive test suite for direct messaging endpoints and authorization rules."""

import uuid
from datetime import datetime, timedelta
import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from backend.app.core.security import create_access_token, get_password_hash
from backend.app.models.enums import NotificationType, UserRole, WasteCategory
from backend.app.models.notification import Notification
from backend.app.models.messaging import Conversation, Message
from backend.app.models.report import WasteReport
from backend.app.models.user import User


def _create_user(db: Session, role: UserRole, prefix: str = "user") -> tuple[User, str]:
    """Helper to create a user and valid JWT token."""
    unique_email = f"{prefix}_{uuid.uuid4().hex[:6]}@greenloop.local"
    user = User(
        name=f"{prefix.capitalize()} Test",
        email=unique_email,
        password_hash=get_password_hash("Password123!"),
        role=role,
        is_active=True,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    token = create_access_token(subject=str(user.id), role=role.value)
    return user, token


class TestMessagingEndpoints:

    def test_citizen_cannot_message_another_citizen(self, client: TestClient, db_session: Session):
        """Citizens cannot initiate direct chat with another Citizen."""
        citizen1, token1 = _create_user(db_session, UserRole.CITIZEN, prefix="c1")
        citizen2, _ = _create_user(db_session, UserRole.CITIZEN, prefix="c2")

        response = client.post(
            "/api/v1/messaging/conversations",
            headers={"Authorization": f"Bearer {token1}"},
            json={"recipient_id": citizen2.id, "initial_message": "Hello citizen"},
        )
        res_data = response.json()
        error_msg = res_data.get("error", {}).get("message") or res_data.get("detail", "")
        assert "Citizens can only contact Collectors or Administrators" in error_msg

    def test_citizen_can_message_collector(self, client: TestClient, db_session: Session):
        """Citizen can initiate direct conversation with a Collector."""
        citizen, token = _create_user(db_session, UserRole.CITIZEN, prefix="citizen")
        collector, _ = _create_user(db_session, UserRole.COLLECTOR, prefix="collector")

        response = client.post(
            "/api/v1/messaging/conversations",
            headers={"Authorization": f"Bearer {token}"},
            json={"recipient_id": collector.id, "initial_message": "Hi Collector, about my pickup."},
        )
        assert response.status_code == status.HTTP_201_CREATED
        data = response.json()
        assert "id" in data
        assert len(data["participants"]) == 2

    def test_collector_cannot_initiate_conversation_with_another_collector(
        self, client: TestClient, db_session: Session
    ):
        _, token = _create_user(db_session, UserRole.COLLECTOR, prefix="col_sender")
        recipient, _ = _create_user(db_session, UserRole.COLLECTOR, prefix="col_recipient")

        response = client.post(
            "/api/v1/messaging/conversations",
            headers={"Authorization": f"Bearer {token}"},
            json={"recipient_id": recipient.id},
        )

        assert response.status_code == status.HTTP_403_FORBIDDEN

    def test_reusing_existing_conversation(self, client: TestClient, db_session: Session):
        """Initiating a conversation with the same recipient reuses the existing thread."""
        citizen, token = _create_user(db_session, UserRole.CITIZEN, prefix="cit_reuse")
        collector, _ = _create_user(db_session, UserRole.COLLECTOR, prefix="col_reuse")

        resp1 = client.post(
            "/api/v1/messaging/conversations",
            headers={"Authorization": f"Bearer {token}"},
            json={"recipient_id": collector.id},
        )
        assert resp1.status_code == status.HTTP_201_CREATED
        conv1_id = resp1.json()["id"]

        resp2 = client.post(
            "/api/v1/messaging/conversations",
            headers={"Authorization": f"Bearer {token}"},
            json={"recipient_id": collector.id},
        )
        assert resp2.status_code == status.HTTP_201_CREATED
        assert resp2.json()["id"] == conv1_id

    def test_non_participant_cannot_access_messages(self, client: TestClient, db_session: Session):
        """A user who is not a participant in a conversation cannot read messages."""
        citizen1, token1 = _create_user(db_session, UserRole.CITIZEN, prefix="cit_nonp")
        collector, _ = _create_user(db_session, UserRole.COLLECTOR, prefix="col_nonp")
        citizen2, token2 = _create_user(db_session, UserRole.CITIZEN, prefix="cit2_nonp")

        # Citizen 1 starts conversation with Collector
        conv_resp = client.post(
            "/api/v1/messaging/conversations",
            headers={"Authorization": f"Bearer {token1}"},
            json={"recipient_id": collector.id, "initial_message": "Private message"},
        )
        conv_id = conv_resp.json()["id"]

        # Citizen 2 attempts to fetch messages of Citizen 1's conversation
        get_resp = client.get(
            f"/api/v1/messaging/conversations/{conv_id}/messages",
            headers={"Authorization": f"Bearer {token2}"},
        )
        assert get_resp.status_code == status.HTTP_404_NOT_FOUND

    def test_send_and_retrieve_messages_and_unread_count(self, client: TestClient, db_session: Session):
        """Send message, check list, pagination, and unread count."""
        citizen, cit_token = _create_user(db_session, UserRole.CITIZEN, prefix="cit_flow")
        collector, col_token = _create_user(db_session, UserRole.COLLECTOR, prefix="col_flow")

        conv_resp = client.post(
            "/api/v1/messaging/conversations",
            headers={"Authorization": f"Bearer {cit_token}"},
            json={"recipient_id": collector.id},
        )
        conv_id = conv_resp.json()["id"]

        # Send text message from Citizen
        msg_resp = client.post(
            f"/api/v1/messaging/conversations/{conv_id}/messages",
            headers={"Authorization": f"Bearer {cit_token}"},
            json={"body": "Hello world from test!", "sender_id": collector.id},
        )
        assert msg_resp.status_code == status.HTTP_201_CREATED
        msg_data = msg_resp.json()
        assert msg_data["body"] == "Hello world from test!"
        assert msg_data["sender_id"] == citizen.id

        # Collector checks unread count -> 1
        unread_resp = client.get(
            "/api/v1/messaging/unread-count",
            headers={"Authorization": f"Bearer {col_token}"},
        )
        assert unread_resp.status_code == status.HTTP_200_OK
        assert unread_resp.json()["unread_count"] >= 1

        # Collector views messages -> marks read
        list_resp = client.get(
            f"/api/v1/messaging/conversations/{conv_id}/messages",
            headers={"Authorization": f"Bearer {col_token}"},
        )
        assert list_resp.status_code == status.HTTP_200_OK
        assert len(list_resp.json()["items"]) >= 1

        # Collector checks unread count -> 0
        unread_after = client.get(
            "/api/v1/messaging/unread-count",
            headers={"Authorization": f"Bearer {col_token}"},
        )
        assert unread_after.json()["unread_count"] == 0

    def test_message_notification_is_persisted_for_recipient(self, client: TestClient, db_session: Session):
        citizen, citizen_token = _create_user(db_session, UserRole.CITIZEN, prefix="cit_notice")
        collector, collector_token = _create_user(db_session, UserRole.COLLECTOR, prefix="col_notice")
        conversation = client.post(
            "/api/v1/messaging/conversations",
            headers={"Authorization": f"Bearer {citizen_token}"},
            json={"recipient_id": collector.id},
        ).json()

        response = client.post(
            f"/api/v1/messaging/conversations/{conversation['id']}/messages",
            headers={"Authorization": f"Bearer {citizen_token}"},
            json={"body": "Pickup is ready"},
        )

        assert response.status_code == status.HTTP_201_CREATED
        notification = client.get(
            "/api/v1/notifications",
            headers={"Authorization": f"Bearer {collector_token}"},
        ).json()["items"][0]
        assert notification["type"] == NotificationType.NEW_MESSAGE.value
        assert notification["entity_type"] == "conversation"
        assert notification["entity_id"] == conversation["id"]
        assert notification["actor_id"] == citizen.id
        assert db_session.query(Notification).filter_by(user_id=collector.id).count() == 1

    def test_notification_failure_does_not_lose_persisted_message(
        self, client: TestClient, db_session: Session, monkeypatch: pytest.MonkeyPatch
    ):
        citizen, citizen_token = _create_user(db_session, UserRole.CITIZEN, prefix="cit_notice_fail")
        collector, _ = _create_user(db_session, UserRole.COLLECTOR, prefix="col_notice_fail")
        conversation = client.post(
            "/api/v1/messaging/conversations",
            headers={"Authorization": f"Bearer {citizen_token}"},
            json={"recipient_id": collector.id},
        ).json()

        def fail_notification(**_kwargs):
            raise SQLAlchemyError("notification persistence unavailable")

        monkeypatch.setattr(
            "backend.app.services.messaging_service.NotificationService.create_notification",
            fail_notification,
        )
        response = client.post(
            f"/api/v1/messaging/conversations/{conversation['id']}/messages",
            headers={"Authorization": f"Bearer {citizen_token}"},
            json={"body": "Message must still persist"},
        )

        assert response.status_code == status.HTTP_201_CREATED
        assert db_session.query(Message).filter_by(conversation_id=conversation["id"]).count() == 1

    def test_reopening_conversation_does_not_resend_initial_message(
        self, client: TestClient, db_session: Session
    ):
        citizen, token = _create_user(db_session, UserRole.CITIZEN, prefix="cit_once")
        collector, _ = _create_user(db_session, UserRole.COLLECTOR, prefix="col_once")
        headers = {"Authorization": f"Bearer {token}"}

        first = client.post(
            "/api/v1/messaging/conversations",
            headers=headers,
            json={"recipient_id": collector.id, "initial_message": "Sent once"},
        )
        second = client.post(
            "/api/v1/messaging/conversations",
            headers=headers,
            json={"recipient_id": collector.id, "initial_message": "Do not duplicate"},
        )

        assert first.status_code == second.status_code == status.HTTP_201_CREATED
        assert first.json()["id"] == second.json()["id"]
        history = client.get(
            f"/api/v1/messaging/conversations/{first.json()['id']}/messages",
            headers=headers,
        ).json()
        assert [message["body"] for message in history["items"]] == ["Sent once"]

    def test_latest_message_pages_preserve_order_and_mark_only_fetched_page_read(
        self, client: TestClient, db_session: Session
    ):
        citizen, citizen_token = _create_user(db_session, UserRole.CITIZEN, prefix="cit_pages")
        collector, collector_token = _create_user(db_session, UserRole.COLLECTOR, prefix="col_pages")
        headers = {"Authorization": f"Bearer {citizen_token}"}
        conversation = client.post(
            "/api/v1/messaging/conversations",
            headers=headers,
            json={"recipient_id": collector.id},
        ).json()

        for body in ("first", "second", "third"):
            sent = client.post(
                f"/api/v1/messaging/conversations/{conversation['id']}/messages",
                headers=headers,
                json={"body": body},
            )
            assert sent.status_code == status.HTTP_201_CREATED

        recipient_headers = {"Authorization": f"Bearer {collector_token}"}
        latest = client.get(
            f"/api/v1/messaging/conversations/{conversation['id']}/messages",
            params={"latest": "true", "skip": 0, "limit": 2},
            headers=recipient_headers,
        )
        assert latest.status_code == status.HTTP_200_OK
        assert [message["body"] for message in latest.json()["items"]] == ["second", "third"]
        assert latest.json()["has_more"] is True
        assert latest.json()["unread_count"] == 1

        older = client.get(
            f"/api/v1/messaging/conversations/{conversation['id']}/messages",
            params={"latest": "true", "skip": 2, "limit": 2},
            headers=recipient_headers,
        )
        assert [message["body"] for message in older.json()["items"]] == ["first"]
        assert older.json()["unread_count"] == 0

    def test_non_participant_cannot_send_or_mark_conversation_read(
        self, client: TestClient, db_session: Session
    ):
        citizen, citizen_token = _create_user(db_session, UserRole.CITIZEN, prefix="cit_member")
        collector, _ = _create_user(db_session, UserRole.COLLECTOR, prefix="col_member")
        outsider, outsider_token = _create_user(db_session, UserRole.CITIZEN, prefix="cit_outsider")
        conversation = client.post(
            "/api/v1/messaging/conversations",
            headers={"Authorization": f"Bearer {citizen_token}"},
            json={"recipient_id": collector.id},
        ).json()
        outsider_headers = {"Authorization": f"Bearer {outsider_token}"}

        send_response = client.post(
            f"/api/v1/messaging/conversations/{conversation['id']}/messages",
            headers=outsider_headers,
            json={"body": "Unauthorized"},
        )
        read_response = client.post(
            f"/api/v1/messaging/conversations/{conversation['id']}/read",
            headers=outsider_headers,
        )

        assert send_response.status_code == status.HTTP_404_NOT_FOUND
        assert read_response.status_code == status.HTTP_404_NOT_FOUND

    def test_report_conversation_requires_both_participants_to_be_related(
        self, client: TestClient, db_session: Session
    ):
        owner, owner_token = _create_user(db_session, UserRole.CITIZEN, prefix="cit_report_owner")
        unrelated, unrelated_token = _create_user(db_session, UserRole.CITIZEN, prefix="cit_unrelated")
        collector, _ = _create_user(db_session, UserRole.COLLECTOR, prefix="col_report")
        report = WasteReport(
            user_id=owner.id,
            collector_id=collector.id,
            category=WasteCategory.PLASTIC,
            description="Bags near the park",
            location="North entrance",
        )
        db_session.add(report)
        db_session.commit()
        db_session.refresh(report)

        owner_response = client.post(
            "/api/v1/messaging/conversations",
            headers={"Authorization": f"Bearer {owner_token}"},
            json={"recipient_id": collector.id, "entity_type": "report", "entity_id": report.id},
        )
        unrelated_response = client.post(
            "/api/v1/messaging/conversations",
            headers={"Authorization": f"Bearer {unrelated_token}"},
            json={"recipient_id": collector.id, "entity_type": "report", "entity_id": report.id},
        )

        assert owner_response.status_code == status.HTTP_201_CREATED
        assert unrelated_response.status_code == status.HTTP_403_FORBIDDEN

    def test_conversation_listing_is_paginated_and_scoped_to_current_user(
        self, client: TestClient, db_session: Session
    ):
        citizen, citizen_token = _create_user(db_session, UserRole.CITIZEN, prefix="cit_list")
        collectors = [
            _create_user(db_session, UserRole.COLLECTOR, prefix=f"col_list_{index}")[0]
            for index in range(3)
        ]
        headers = {"Authorization": f"Bearer {citizen_token}"}
        conversation_ids = []
        for collector in collectors:
            response = client.post(
                "/api/v1/messaging/conversations",
                headers=headers,
                json={"recipient_id": collector.id},
            )
            assert response.status_code == status.HTTP_201_CREATED
            conversation_ids.append(response.json()["id"])

        conversations = (
            db_session.query(Conversation)
            .filter(Conversation.id.in_(conversation_ids))
            .order_by(Conversation.id)
            .all()
        )
        base_time = datetime(2025, 1, 1)
        for index, conversation in enumerate(conversations):
            conversation.updated_at = base_time + timedelta(days=index)
        db_session.commit()

        page = client.get(
            "/api/v1/messaging/conversations",
            params={"skip": 1, "limit": 1},
            headers=headers,
        )
        _, outsider_token = _create_user(db_session, UserRole.CITIZEN, prefix="cit_list_out")
        outsider_page = client.get(
            "/api/v1/messaging/conversations",
            headers={"Authorization": f"Bearer {outsider_token}"},
        )

        assert page.status_code == status.HTTP_200_OK
        assert page.json()["total"] == 3
        assert [item["id"] for item in page.json()["items"]] == [conversations[1].id]
        assert outsider_page.json()["total"] == 0
        assert outsider_page.json()["items"] == []
