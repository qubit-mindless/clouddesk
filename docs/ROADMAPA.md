# Roadmapa CloudDesk

Plan dostarczania projektu etapami. Każdy etap kończy się oddaniem sprawozdania: każdy członek zespołu wysyła własny PDF ze screenami i opisem swojego wkładu, do 23:59 w dniu terminu.

## Terminy
| Etap | Co dostarczamy | Termin | Stan |
|---|---|---|---|
| 01 | Zespół i role, deklaracja, repo, tablica Kanban, pierwszy szkic architektury | 10.10.2026 | ✅ |
| 02 | Rozpisane i przypisane zadania, diagram 3-tier, struktura repo, README | 10.10.2026 | ✅ |
| 03 | Subskrypcja Azure, konta zespołu z MFA, sieć i podsieci, NSG – w Terraformie | 24.10.2026 | ✅ |
| 04 | Frontend: lista zgłoszeń na danych testowych, hosting w warstwie web | 24.10.2026 | ✅ |
| 05 | Backend: API zgłoszeń z walidacją, PostgreSQL w podsieci prywatnej | 25.10.2026 | ✅ |
| 06 | Frontend połączony z API, obsługa ładowania i błędów, dokumentacja API | 25.10.2026 | ✅ |
| 07 | Pipeline CI: build, testy, skanowanie sekretów i podatności, ochrona main | 14.11.2026 | ✅ |
| 08 | Automatyczny deploy do Azure po zielonym CI (OIDC) | 14.11.2026 | ✅ |
| 09 | Hardening sieci, HTTPS z przekierowaniem, tabela reguł zapory w README | 28.11.2026 | ✅ |
| 10 | Budżet i alerty kosztowe, `/health`, centralne logi, dashboard | 28.11.2026 | ✅ |
| 11 | Testy API i E2E (Playwright) uruchamiane w CI | 29.11.2026 | ✅ |
| 12 | Code freeze, poprawki, przypadki brzegowe, wydanie `v1.0.0-rc1` | 29.11.2026 | ✅ code freeze 28.11, tag `v1.0.0-rc1` 28.11 |
| 13 | Dokumentacja końcowa: README, diagram w Mermaid, `.env.example`, porządki | 05.12.2026 | ✅ README końcowy, clean code (#147, #148) |
| 14 | Próba generalna: demo na żywo, deploy na żywo, slajdy | 05.12.2026 | ✅ próba live CI/CD 5.12: merge → nowy frontend na produkcji w 6 min 14 s (PR #210, Deploy #86) |
| 15 | **Prezentacja końcowa i demo** | 06.12.2026 | ⏳ 6.12 |

Stan na 5.12.2026: prace z etapów 01–14 zrobione (sprawozdania B13 i B14 do 5.12, 23:59), wersja kandydująca `v1.0.0-rc1` (tag 28.11) działa na produkcji, finał 6.12. Terminy szły parami, a 24–25.10 i 28–29.11 kumulowały się po 4 etapy.

## Jak to zrobimy

**Etap 03: sieć.**
- Terraform w `terraform/` (provider `azurerm`), stan zdalny w Azure Storage.
- VNet `10.0.0.0/16` z podsieciami `snet-web` / `snet-app` / `snet-db`.
- Każda podsieć ma własną NSG, a ruch przechodzi tylko o jedną warstwę w dół.
- Konta w Entra ID z MFA i minimalnymi rolami.

**Etapy 04–06: aplikacja.**
- Zasób główny to `/api/tickets`. Potem doszły `/api/auth`, `/api/tickets/{id}/assistant` (czat AI), historia, aktywność, powiadomienia, pulpit SLA i konta (pełna lista: tabela API w README). Komentarze i załączniki (`/api/tickets/{id}/comments`, `/attachments`) mają tabele w bazie, ale API odłożono do v2.0.
- Backend: routery → serwisy → repozytoria, a dane wychodzą jako DTO (Pydantic). Migracje bazy w Alembic.
- Frontend:
  - stany ładowania, błędów i sukcesu;
  - walidacja formularzy przed wysłaniem;
  - `data-testid` na elementach używanych w testach.

**Etapy 07–08: CI/CD.**
- Workflow **CI** (`ci.yml`): skan sekretów → lint, build, testy, migracje, Trivy; po zielonym CI na `main` workflow **Deploy** (`deploy.yml`): obraz → migracje i Container Apps → vm-web → testy API i E2E.
- Skanowanie: Gitleaks / GitHub Secret Scanning, Trivy, CodeQL, Dependabot.
- Logowanie do Azure przez OIDC (`azure/login`), bez stałych kluczy.
- Obrazy kontenerów trafiają do GHCR.

**Etapy 09–10: produkcja.**
- Baza i backend bez publicznego dostępu, SSH zamknięty.
- HTTPS na Nginx z certyfikatem i przekierowaniem 80 → 443.
- Budżet w Cost Management z alertami do całego zespołu.
- Logi w Log Analytics (bez Application Insights), dashboard w portalu Azure.

**Etapy 11–14: jakość i finał.**
- Testy backendu (pytest), testy API na wdrożonej aplikacji (Jest + Supertest) i E2E (Playwright), z raportami jako artefaktami CI.
- Gałąź `release/v1.0.0`, tag `v1.0.0-rc1` i Release Notes.
- Dane demonstracyjne i nagranie zapasowe demo.

## Ustalenia techniczne zespołu
- Baza: **PostgreSQL 16**, port 5432.
- Backend: **FastAPI na porcie 8000**.
- Ścieżki API: `/api/<zasób w liczbie mnogiej>`.
- Chmura: **Azure for Students**. Region: `polandcentral` (asystent AI: `swedencentral`).
- Gotowych przykładów z sieci nie kopiujemy. Piszemy konfigurację pod nasz stos i sprawdzamy ją w dokumentacji narzędzi.
