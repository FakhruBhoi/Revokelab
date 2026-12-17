# Revokelab
Security App
<div align="center">

# REVOKELAB

**Zero-Trust Access-Revocation Observatory**

*Revocation is a claim. This is the proof.*

Continuous post-revocation auditing across REST APIs and live Realtime WebSocket streams—exposing stale caches, zombie tokens, and post-cutoff canary leaks at the exact millisecond access terminates.

![React](https://img.shields.io/badge/React-TypeScript-141414?style=flat-square&logo=react&logoColor=61DAFB)
![Vite](https://img.shields.io/badge/Vite-Bundler-141414?style=flat-square&logo=vite&logoColor=646CFF)
![FastAPI](https://img.shields.io/badge/FastAPI-Controller-141414?style=flat-square&logo=fastapi&logoColor=009688)
![Supabase](https://img.shields.io/badge/Supabase-Auth%20%7C%20RLS%20%7C%20Realtime-141414?style=flat-square&logo=supabase&logoColor=3ECF8E)
![Three.js](https://img.shields.io/badge/Three.js-3D%20Telemetry-141414?style=flat-square&logo=threedotjs&logoColor=white)
![GSAP](https://img.shields.io/badge/GSAP-ScrollTrigger%20%2B%20Lenis-141414?style=flat-square)

</div>

---

## Overview

Most cloud applications assume that removing a user in a database immediately terminates their access. In practice, open **Realtime WebSocket subscriptions**, **cached grants**, and **lingering JWT ("zombie") tokens** can continue streaming confidential data long after revocation.

**RevokeLab** is an automated Zero-Trust security testing framework that acts as an independent auditor. It pairs a **Target user (Alice)** against a healthy **Control user (Bob)**, revokes Alice's access, injects a unique cryptographic **canary watermark** after the cutoff window, and proves—with millisecond-level timestamps—whether both **REST APIs** and **Realtime WebSocket streams** actually cut her off.

---

## System Architecture

```mermaid
flowchart LR
    subgraph FE ["Frontend (React + TypeScript + Vite)"]
        A["Alice Workspace<br/>(Target Subject)"]
        B["Bob Workspace<br/>(Control Baseline)"]
        AD["Admin Control Center<br/>(/dashboard, /simulator, /reports)"]
    end

    subgraph BE ["Local FastAPI Controller (:8000)"]
        H["1. Session Handshake"]
        R["2. Revocation Dispatcher<br/>& Scheduler"]
        C["3. Cutoff Hold Timer"]
        P["4. Canary Probe Engine"]
        V["5. Verdict & Audit Engine"]
        WS["WebSocket Telemetry<br/>/ws/admin/telemetry"]
    end

    subgraph SB ["Supabase Cloud"]
        AUTH["Supabase Auth (JWT)"]
        PG["PostgreSQL + Row-Level Security"]
        RT["Realtime WebSocket Broker"]
        CH["Chaos Enforcement Switch"]
    end

    A <-->|REST / Realtime| RT
    B <-->|REST / Realtime| RT
    AD <-->|Commands / Live Telemetry| WS
    AD -->|Supabase Auth| AUTH

    H --> R --> C --> P --> V
    R -->|Update status = revoked| PG
    P -->|Inject CANARY token| RT
    V -->|Verify 403 / 200 OK| PG
    CH -.->|strict_rls / public_stream / cached_ttl| RT
    V --> WS
```

---

## Verification Workflow (Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Admin Control Center
    participant API as FastAPI Controller (:8000)
    participant DB as Supabase (PostgreSQL + RLS)
    participant RT as Realtime WebSocket
    actor Alice as Alice (Target)
    actor Bob as Bob (Control)

    Admin->>API: Launch Experiment (Standard / Chaos / Zombie / Blast-Radius)
    API->>DB: Verify active sessions (Alice & Bob = 200 OK)
    API->>DB: Revoke Alice (status = 'revoked', revoked_at = UTC)
    API-->>Admin: Telemetry: REVOCATION_DISPATCHED
    Note over API: Wait Cutoff Hold Window (e.g., 1.5s)
    API->>RT: Inject Unique Canary (CANARY-XXXX-POST_REVOKE)
    API->>DB: Probe REST API as Alice
    DB-->>API: 403 Forbidden (Blocked by RLS)
    API->>DB: Probe REST API as Bob (Control)
    DB-->>API: 200 OK (Healthy Baseline)
    alt Strict RLS Mode (Expected)
        RT--xAlice: 403 / Channel Severed (0 Canary Leaks)
        API-->>Admin: Verdict: PASS (Verified)
    else Vulnerable Mode / Leak Detected
        RT->>Alice: Canary Received Post-Cutoff!
        API-->>Admin: Verdict: FAIL (CANARY LEAKED)
    end
```

---

## Key Features

### Dual-Role Security Observatory
* **Role-Gated Navigation:** Administrators see all modules (`Overview`, `Admin Dashboard`, `Simulator`, `Admin X-Ray`, `Workspace`, `Certificates`). Employees see only `Overview`, `Simulator`, and `Workspace`—direct URL access to admin routes is blocked.
* **Persistent Session Hydration:** Supabase Auth sessions sync across reloads via `getSession()` and `sessionStorage`.

### Admin Control Center (`/dashboard`)
* **Manual & Scheduled Revocation:** One-click **Revoke Now** and **Undo Revoke (Restore)** backed by the FastAPI `service_role` endpoint, plus a **Scheduled Auto-Revocation Timer** (`15s Demo`, `1 Min`, `5 Mins`, `1 Hour`).
* **Chaos Enforcement Switch:** Live toggle between `strict_rls`, `vulnerable_public_stream`, and `cached_ttl_sim`.
* **Experiment Launchers:** Trigger **Standard**, **Chaos Leak**, **Zombie-Token (401/403)**, and **Blast-Radius** (concurrent socket) audits.
* **Strict View-Only Employee Split Dock:** Real-time right-hand observer panel showing Alice's workspace state, messages, and lockdown gate with enforced read-only mode (`pointer-events-none`).
* **Manual Canary Watermark Injector:** Publish custom canary tokens to test live leakage.

### Employee Cloud Workspace (`/workspace`)
* **Live Project Dispatch & Peer Sharing:** Real-time chat (`public.project_messages`) and shared file/snippet cards between Alice and Bob, enforced live by PostgreSQL RLS (`201 Created` when active, `403 Forbidden — Write Blocked by RLS` when revoked).
* **Admin ↔ Employee Escalation Desk:** Direct two-way Q&A thread for compliance checks and access-extension requests.
* **Confidential Document Vault & Task Checklist:** RLS-protected document previews, toggleable secret keys (`secret_payload`), and sprint task tracking.
* **ZeroTrustGuard Lockdown Gate:** Portal-rendered `ACCESS REVOKED` overlay backed by the closing security gate video (`lockdown_shutter.mp4`) and exact `revoked_at` UTC timestamp.

### Split-Brain Simulator (`/simulator`)
* **Live 3D Mesh / Node Workflow Graph:** Color-coded Three.js network connecting **Alice (Amber/Crimson)**, **Bob (Emerald)**, **FastAPI Controller (Indigo)**, **Auth JWT (Violet)**, **PostgreSQL RLS (Teal)**, and **Realtime WS (Sky Blue)**.
* **Live Step Explanation & Telemetry Log:** Synchronized plain-English narration paired with timestamped WebSocket frames.

### Audit Reports & Certificates (`/reports` — Admin Only)
* **Latency Decomposition Charts:** Breakdown across `Network`, `DB Commit`, and `Enforcement`, plus Blast-Radius `p50 / p95 / max` latency metrics.
* **Searchable Forensic Log Table:** Filter by `PASS`, `FAIL`, `REVOCATION`, or `CANARY`.
* **One-Click Exports:** Download reports as **JSON**, **CSV**, or print-ready **PDF**.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React, TypeScript, Vite, Tailwind CSS |
| **3D & Motion** | Three.js, GSAP (`ScrollTrigger`), Lenis Smooth Scroll, Framer Motion |
| **Backend Controller** | Python, FastAPI, Uvicorn, WebSockets, SQLite |
| **Cloud & Database** | Supabase Auth (JWT), PostgreSQL, Row-Level Security (RLS), Realtime |
| **Typography** | DM Sans, Cormorant Garamond (Italic), IBM Plex Mono |

---

## Project Structure

```text
RevokeLab/
├── controller/                  # Local FastAPI Audit Controller (:8000)
│   ├── app/
│   │   ├── main.py              # REST endpoints, scheduler, WS telemetry
│   │   └── ...
│   └── requirements.txt
├── frontend/                    # React + TypeScript + Vite Application
│   ├── public/
│   │   └── media/               # Hero/team videos, gate video, logo.png
│   ├── src/
│   │   ├── components/
│   │   │   ├── employee/        # ZeroTrustGuard portal modal
│   │   │   ├── simulator/       # LiveWorkflowGraph (Three.js)
│   │   │   ├── three/           # HeroCitadel / HeroMeshGraph
│   │   │   ├── AboutTeamSection.tsx
│   │   │   ├── CleanMediaFrame.tsx
│   │   │   ├── Navbar.tsx
│   │   │   └── SpotlightLogo.tsx
│   │   ├── context/             # AuthContext, ThemeContext
│   │   ├── lib/                 # supabase.ts, smoothScroll.ts
│   │   └── pages/
│   │       ├── LandingPage.tsx
│   │       ├── AdminDashboard.tsx
│   │       ├── SplitBrainSimulator.tsx
│   │       ├── EmployeeWorkspace.tsx
│   │       └── AuditReportsPage.tsx
│   └── package.json
└── README.md
```

---

## Getting Started

### Prerequisites
* **Node.js** 18+ and **npm**
* **Python** 3.10+
* A **Supabase** project with Auth, `project_members`, `project_messages`, and RLS policies configured

### 1. Start the FastAPI Controller
```bash
cd controller
python -m venv venv
# Windows
venv\Scripts\activate
# macOS / Linux
source venv/bin/activate

pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

### 2. Start the Frontend
```bash
cd frontend
npm install
npm run dev
```

Open **`http://localhost:5173`** in your browser.

---

## Supabase RLS Policy Summary

Run these core policies in your **Supabase SQL Editor** to ensure active members can broadcast messages while revoked users are blocked with `403 Forbidden`:

```sql
ALTER TABLE public.project_messages
ALTER COLUMN sender_id SET DEFAULT auth.uid();

DROP POLICY IF EXISTS "Active members can insert messages" ON public.project_messages;
CREATE POLICY "Active members can insert messages"
ON public.project_messages FOR INSERT TO authenticated
WITH CHECK (
    EXISTS (
        SELECT 1 FROM public.project_members pm
        WHERE pm.project_id = project_messages.project_id
          AND pm.user_id = auth.uid()
          AND pm.status = 'active'
    )
);

DROP POLICY IF EXISTS "Admins update project memberships" ON public.project_members;
CREATE POLICY "Admins update project memberships"
ON public.project_members FOR UPDATE TO authenticated
USING (public.is_any_active_admin())
WITH CHECK (public.is_any_active_admin());
```

---

## Key Controller Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `WS` | `/ws/admin/telemetry` | Streams live experiment steps, packets, and countdown ticks |
| `GET` | `/api/experiments` | Retrieves historical experiment runs and audit metrics |
| `POST` | `/api/cloud/member-status` | Immediately sets a member to `active` or `revoked` (`service_role`) |
| `POST` | `/api/cloud/schedule-revocation` | Schedules automatic revocation after `delay_seconds` |
| `DELETE` | `/api/cloud/schedule-revocation` | Cancels an active scheduled revocation timer |

---

## Demo Accounts

| Role | Email | Password |
| :--- | :--- | :--- |
| **Administrator** | `admin@revokelab.test` | `AdminPass123!` |
| **Employee (Target)** | `alice@revokelab.test` | `TestPass123!` |
| **Employee (Control)** | `bob@revokelab.test` | `TestPass123!` |

---

## Research & Development Team

**Department of CSE (Artificial Intelligence & Machine Learning)**  
Muffakham Jah College of Engineering & Technology (Osmania University), Hyderabad

* **Quratulain Nayeem** — *AI & Machine Learning Engineering*
* **Samia Areej** — *AI & Machine Learning Engineering*
* **Bushra Vaseem** — *AI & Machine Learning Engineering*

---
`````*By FakruddinSyed*`````
