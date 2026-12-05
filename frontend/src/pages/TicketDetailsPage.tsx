import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { ApiError, errorMessage } from '../api/client'
import type { Ticket, TicketStatus } from '../api/types'
import { deleteTicket, getTicket, takeTicket, updateTicket } from '../api/tickets'
import { AssistantPanel } from '../components/AssistantPanel'
import { canDeleteTicket, canEditTicket, canManageTicket } from '../auth/permissions'
import { ErrorState } from '../components/ErrorState'
import { Loading } from '../components/Loading'
import { TicketDetails } from '../components/TicketDetails'
import { TicketTimeline } from '../components/TicketTimeline'
import { useAuth } from '../hooks/useAuth'
import { useRequest } from '../hooks/useRequest'
import { useToast } from '../hooks/useToast'
import { isClosed } from '../utils/ticket'

// Szybkie akcje technika (bez wchodzenia w „Edytuj”): następny krok zależny od bieżącego statusu.
// Backend nie ogranicza przejść między statusami, więc zamknięte zgłoszenie też można otworzyć ponownie.
interface StatusAction {
  id: 'start' | 'resolve' | 'close' | 'reopen'
  label: string
  busyLabel: string
  status: TicketStatus
  done: (id: number) => string
  primary: boolean
}

const START: StatusAction = {
  id: 'start',
  label: 'Rozpocznij pracę',
  busyLabel: 'Zapisywanie…',
  status: 'IN_PROGRESS',
  done: (id) => `Rozpoczęto pracę nad zgłoszeniem #${id}.`,
  primary: true,
}
const RESOLVE: StatusAction = {
  id: 'resolve',
  label: 'Rozwiązane',
  busyLabel: 'Zapisywanie…',
  status: 'RESOLVED',
  done: (id) => `Zgłoszenie #${id} oznaczono jako rozwiązane.`,
  primary: true,
}
const CLOSE: StatusAction = {
  id: 'close',
  label: 'Zamknij',
  busyLabel: 'Zamykanie…',
  status: 'CLOSED',
  done: (id) => `Zamknięto zgłoszenie #${id}.`,
  primary: true,
}
const REOPEN: StatusAction = {
  id: 'reopen',
  label: 'Otwórz ponownie',
  busyLabel: 'Otwieranie…',
  status: 'IN_PROGRESS',
  done: (id) => `Otwarto ponownie zgłoszenie #${id}.`,
  primary: false,
}

const STATUS_ACTIONS: Record<TicketStatus, StatusAction[]> = {
  NEW: [START],
  ASSIGNED: [START],
  IN_PROGRESS: [RESOLVE],
  RESOLVED: [CLOSE, REOPEN],
  CLOSED: [REOPEN],
}

export function TicketDetailsPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const toast = useToast()
  const { user } = useAuth()
  const location = useLocation()
  const locationState = location.state as { listSearch?: string; justCreated?: boolean } | null
  const listSearch = locationState?.listSearch ?? ''
  // „Właśnie utworzone” zużywamy raz: zapamiętujemy przy wejściu i czyścimy w historii, żeby odświeżenie strony
  // nie wysyłało ponownie automatycznego pytania do asystenta (każde zużywa limit).
  const [autoSuggest] = useState(locationState?.justCreated === true)
  useEffect(() => {
    if (locationState?.justCreated) navigate(location.pathname, { replace: true, state: { listSearch } })
  }, [locationState?.justCreated, location.pathname, listSearch, navigate])
  const { data: loaded, error, loading, reload } = useRequest(id, (signal) => getTicket(Number(id), signal))
  // Po „Pomogło – zamknij” i po szybkiej akcji technika podmieniamy zgłoszenie odpowiedzią API – bez migania strony ładowaniem.
  const [updated, setUpdated] = useState<Ticket>()
  const ticket = updated && loaded && updated.id === loaded.id ? updated : loaded
  // Oś historii pobiera się przy montowaniu – nowy klucz po szybkiej akcji ładuje ją od nowa.
  const [historyVersion, setHistoryVersion] = useState(0)
  // Akcja w trakcie zapisu; ref chroni przed podwójnym kliknięciem jeszcze przed ponownym renderem.
  const [pendingAction, setPendingAction] = useState<string | null>(null)
  const acting = useRef(false)
  const [deleting, setDeleting] = useState(false)
  const notFound = error instanceof ApiError && error.status === 404

  const handleDelete = async () => {
    if (!ticket || !window.confirm(`Usunąć zgłoszenie #${ticket.id}? Tej operacji nie da się cofnąć.`)) return
    setDeleting(true)
    try {
      await deleteTicket(ticket.id)
      toast(`Usunięto zgłoszenie #${ticket.id}.`)
    } catch (error) {
      // 404 znaczy, że ktoś usunął je wcześniej – efekt jest ten sam, więc też wracamy do listy.
      if (!(error instanceof ApiError && error.status === 404)) {
        toast(errorMessage(error), 'error')
        setDeleting(false)
        return
      }
      toast(`Zgłoszenie #${ticket.id} zostało już usunięte.`)
    }
    navigate(`/tickets${listSearch}`, { replace: true })
  }

  const runAction = async (actionId: string, action: () => Promise<{ ticket: Ticket; message: string; ok: boolean }>) => {
    if (acting.current) return
    acting.current = true
    setPendingAction(actionId)
    try {
      const result = await action()
      setUpdated(result.ticket)
      setHistoryVersion((v) => v + 1)
      toast(result.message, result.ok ? 'success' : 'error')
    } catch (error) {
      toast(errorMessage(error), 'error')
    } finally {
      acting.current = false
      setPendingAction(null)
    }
  }

  const handleTake = (current: Ticket) =>
    runAction('take', async () => {
      const result = await takeTicket(current.id, user?.login ?? '')
      return result.taken
        ? { ticket: result.ticket, ok: true, message: `Przejęto zgłoszenie #${current.id}.` }
        : {
            ticket: result.ticket,
            ok: false,
            message: `Zgłoszenie #${current.id} przejął już ${result.ticket.assigneeName ?? result.ticket.assignee}.`,
          }
    })

  const handleStatus = (current: Ticket, action: StatusAction) =>
    runAction(action.id, async () => ({
      ticket: await updateTicket(current.id, { status: action.status }),
      ok: true,
      message: action.done(current.id),
    }))

  // Nieprzypisane otwarte zgłoszenie najpierw trzeba przejąć; potem kolejne kroki według statusu.
  const showTake = ticket !== undefined && !ticket.assignee && !isClosed(ticket)
  const statusActions = ticket && !showTake ? STATUS_ACTIONS[ticket.status] : []

  return (
    <>
      <div className="page-actions">
        <Link to={`/tickets${listSearch}`} className="button" data-testid="ticket-back">
          ← Wróć do listy
        </Link>
        {ticket && (
          <div className="page-actions-group">
            {canManageTicket(user) && showTake && (
              <button
                type="button"
                className="primary"
                onClick={() => void handleTake(ticket)}
                disabled={pendingAction !== null}
                data-testid="ticket-action-take"
              >
                {pendingAction === 'take' ? 'Przejmowanie…' : 'Przejmij'}
              </button>
            )}
            {canManageTicket(user) &&
              statusActions.map((action) => (
                <button
                  key={action.id}
                  type="button"
                  className={action.primary ? 'primary' : undefined}
                  onClick={() => void handleStatus(ticket, action)}
                  disabled={pendingAction !== null}
                  data-testid={`ticket-action-${action.id}`}
                >
                  {pendingAction === action.id ? action.busyLabel : action.label}
                </button>
              ))}
            {canEditTicket(user, ticket) && (
              <Link to={`/tickets/${ticket.id}/edit`} state={{ listSearch }} className="button" data-testid="ticket-edit">
                Edytuj
              </Link>
            )}
            {canDeleteTicket(user) && (
              <button type="button" className="danger" onClick={handleDelete} disabled={deleting} data-testid="ticket-delete">
                {deleting ? 'Usuwanie…' : 'Usuń'}
              </button>
            )}
          </div>
        )}
      </div>
      {loading && <Loading label="Ładowanie zgłoszenia…" />}
      {notFound && (
        <p className="empty" data-testid="ticket-not-found">
          Nie znaleziono zgłoszenia #{id}.
        </p>
      )}
      {error !== undefined && !notFound && <ErrorState error={error} onRetry={reload} />}
      {ticket && <TicketDetails ticket={ticket} />}
      {ticket && <TicketTimeline key={historyVersion} ticket={ticket} />}
      {ticket && (
        <AssistantPanel ticketId={ticket.id} reporter={ticket.reporter} autoSuggest={autoSuggest} onResolved={setUpdated} />
      )}
    </>
  )
}
