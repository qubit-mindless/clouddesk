"""API /api/tickets: CRUD, filtry, walidacja (422 w formacie FastAPI), 404, SLA i historia zmian.

Fixtury (baza, zalogowany klient) są w conftest.py.
"""

from datetime import datetime, timedelta

import pytest
from sqlalchemy import func, select

from app.models import Ticket, TicketHistory


def create(client, **overrides):
    body = {"title": "Nie działa VPN", "description": "Błąd logowania po aktualizacji.", "priority": "P2"}
    body.update(overrides)
    return client.post("/api/tickets", json=body)


def parse(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00")).replace(tzinfo=None)


def test_create_returns_201_with_camel_case_and_sla(client):
    res = create(client, priority="P1")
    assert res.status_code == 201
    body = res.json()
    assert body["status"] == "NEW"
    assert body["reporter"] == "admin"
    assert body["reporterName"] == "Administrator"
    assert body["assignee"] is None
    assert body["assigneeName"] is None
    assert {"createdAt", "slaDueAt", "updatedAt", "resolvedAt"} <= body.keys()
    assert parse(body["slaDueAt"]) - parse(body["createdAt"]) == timedelta(hours=4)


@pytest.mark.parametrize(
    ("payload", "field"),
    [
        ({"title": "abc"}, "title"),
        ({"title": "x" * 201}, "title"),
        ({"description": "   "}, "description"),
        ({"priority": "P9"}, "priority"),
        ({"status": "NEW"}, "status"),  # status nadaje backend, nie klient
    ],
)
def test_create_invalid_returns_422_per_field(client, payload, field):
    res = create(client, **payload)
    assert res.status_code == 422
    assert field in {item["loc"][-1] for item in res.json()["detail"]}


def test_get_and_404(client):
    created = create(client).json()
    assert client.get(f"/api/tickets/{created['id']}").json()["title"] == "Nie działa VPN"
    res = client.get("/api/tickets/9999")
    assert res.status_code == 404
    assert "9999" in res.json()["detail"]


def test_list_filters_search_and_pagination(client):
    create(client, title="Drukarka zacięta", priority="P4")
    create(client, title="Serwer plików nie odpowiada", priority="P1")
    create(client, title="Drukarka – brak tonera", priority="P3")

    page = client.get("/api/tickets").json()
    assert page["total"] == 3 and len(page["items"]) == 3 and page["page"] == 1

    assert [t["priority"] for t in client.get("/api/tickets?priority=P1").json()["items"]] == ["P1"]
    assert client.get("/api/tickets?q=drukarka").json()["total"] == 2
    assert client.get("/api/tickets?status=CLOSED").json()["total"] == 0

    first = client.get("/api/tickets?size=2&page=1").json()
    second = client.get("/api/tickets?size=2&page=2").json()
    assert len(first["items"]) == 2 and len(second["items"]) == 1
    assert first["total"] == second["total"] == 3

    assert client.get("/api/tickets?priority=P7").status_code == 422
    assert client.get("/api/tickets?size=0").status_code == 422


def test_patch_assign_status_and_history(client, db):
    ticket = create(client, priority="P3").json()
    tid = ticket["id"]

    res = client.patch(f"/api/tickets/{tid}", json={"assignee": "tech.jan", "status": "ASSIGNED"})
    assert res.status_code == 200
    assert res.json()["assignee"] == "tech.jan" and res.json()["status"] == "ASSIGNED"
    assert res.json()["assigneeName"] == "Jan Kowalski"
    assert client.get("/api/tickets?assignee=tech.jan").json()["total"] == 1

    resolved = client.patch(f"/api/tickets/{tid}", json={"status": "RESOLVED"}).json()
    assert resolved["resolvedAt"] is not None
    reopened = client.patch(f"/api/tickets/{tid}", json={"status": "IN_PROGRESS"}).json()
    assert reopened["resolvedAt"] is None

    with db() as session:
        changes = session.scalars(select(TicketHistory).where(TicketHistory.ticket_id == tid)).all()
        assert [(h.field, h.old_value, h.new_value) for h in changes] == [
            ("assignee", None, "tech.jan"),
            ("status", "NEW", "ASSIGNED"),
            ("status", "ASSIGNED", "RESOLVED"),
            ("status", "RESOLVED", "IN_PROGRESS"),
        ]


def test_patch_priority_recalculates_sla(client):
    ticket = create(client, priority="P4").json()
    updated = client.patch(f"/api/tickets/{ticket['id']}", json={"priority": "P1"}).json()
    assert parse(updated["slaDueAt"]) - parse(updated["createdAt"]) == timedelta(hours=4)


@pytest.mark.parametrize("closed_status", ["RESOLVED", "CLOSED"])
@pytest.mark.parametrize("login", ["admin", "tech.jan"])
def test_patch_priority_of_resolved_ticket_returns_409(login_as, db, closed_status, login):
    """Zmiana priorytetu po rozwiązaniu „poprawiłaby” wstecz termin SLA – blokada dla technika i admina."""
    staff = login_as(login)
    ticket = create(staff, priority="P2").json()
    tid = ticket["id"]
    closed = staff.patch(f"/api/tickets/{tid}", json={"status": closed_status}).json()

    for payload in ({"priority": "P4"}, {"priority": "P4", "status": closed_status}):
        res = staff.patch(f"/api/tickets/{tid}", json=payload)
        assert res.status_code == 409
        assert "Najpierw otwórz je ponownie" in res.json()["detail"]

    after = staff.get(f"/api/tickets/{tid}").json()
    assert after["priority"] == "P2"
    assert after["slaDueAt"] == closed["slaDueAt"] == ticket["slaDueAt"]
    assert after["status"] == closed_status
    with db() as session:
        fields = session.scalars(select(TicketHistory.field).where(TicketHistory.ticket_id == tid)).all()
        assert "priority" not in fields


def test_patch_same_priority_or_other_fields_of_resolved_ticket_still_allowed(client):
    tid = create(client, priority="P2").json()["id"]
    client.patch(f"/api/tickets/{tid}", json={"status": "RESOLVED"})
    res = client.patch(f"/api/tickets/{tid}", json={"priority": "P2", "title": "Nowy tytuł zgłoszenia"})
    assert res.status_code == 200
    assert res.json()["title"] == "Nowy tytuł zgłoszenia"


def test_patch_reopen_and_priority_in_one_request(client):
    ticket = create(client, priority="P2").json()
    tid = ticket["id"]
    client.patch(f"/api/tickets/{tid}", json={"status": "RESOLVED"})
    res = client.patch(f"/api/tickets/{tid}", json={"status": "IN_PROGRESS", "priority": "P4"})
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "IN_PROGRESS" and body["priority"] == "P4" and body["resolvedAt"] is None
    assert parse(body["slaDueAt"]) - parse(body["createdAt"]) == timedelta(days=5)


def test_patch_priority_of_open_ticket_unchanged(login_as):
    tech = login_as("tech.jan")
    tid = create(tech, priority="P4").json()["id"]
    tech.patch(f"/api/tickets/{tid}", json={"status": "IN_PROGRESS"})
    res = tech.patch(f"/api/tickets/{tid}", json={"priority": "P1"})
    assert res.status_code == 200
    assert parse(res.json()["slaDueAt"]) - parse(res.json()["createdAt"]) == timedelta(hours=4)


@pytest.mark.parametrize(
    ("payload", "field"),
    [
        ({"assignee": "nikt"}, "assignee"),
        ({"assignee": "anna.k"}, "assignee"),  # zgłaszającego nie można zrobić technikiem
        ({"title": None}, "title"),
        ({"status": "DONE"}, "status"),
        ({"unknown": 1}, "unknown"),
    ],
)
def test_patch_invalid_returns_422(client, payload, field):
    tid = create(client).json()["id"]
    res = client.patch(f"/api/tickets/{tid}", json=payload)
    assert res.status_code == 422
    assert field in {item["loc"][-1] for item in res.json()["detail"]}


def test_patch_unassign_and_404(client):
    tid = create(client).json()["id"]
    client.patch(f"/api/tickets/{tid}", json={"assignee": "tech.jan"})
    assert client.patch(f"/api/tickets/{tid}", json={"assignee": None}).json()["assignee"] is None
    assert client.patch("/api/tickets/9999", json={"title": "Nowy tytuł"}).status_code == 404


def test_delete_returns_204_then_404(client):
    tid = create(client).json()["id"]
    res = client.delete(f"/api/tickets/{tid}")
    assert res.status_code == 204 and res.content == b""
    assert client.get(f"/api/tickets/{tid}").status_code == 404
    assert client.delete(f"/api/tickets/{tid}").status_code == 404


def test_delete_cascades_history(client, db):
    tid = create(client).json()["id"]
    client.patch(f"/api/tickets/{tid}", json={"assignee": "tech.jan", "status": "ASSIGNED"})
    assert client.delete(f"/api/tickets/{tid}").status_code == 204
    with db() as session:
        assert session.scalar(select(func.count()).select_from(TicketHistory)) == 0
        assert session.get(Ticket, tid) is None


def test_search_treats_like_wildcards_literally(client):
    create(client, title="Drukarka zacięta")
    create(client, title="Rabat 100% na licencje")
    assert client.get("/api/tickets?q=_").json()["total"] == 0
    assert client.get("/api/tickets", params={"q": "100%"}).json()["total"] == 1
