# DSA Mentor Backend

This backend powers the AI tutor for the DSA learning platform. It is designed to work without a paid API key in development mode and can later switch to Claude or other providers via configuration.

## 1) Create the environment

From the repository root:

```powershell
cd "c:\Users\nryog\OneDrive\Desktop\agent\backend ai"
npm install
```

## 2) Configure environment

Copy the example file and edit values if needed:

```powershell
Copy-Item .env.example .env
```

Example values:

```env
PORT=3001
CLIENT_ORIGIN=http://127.0.0.1:5173
AI_PROVIDER=local
ANTHROPIC_API_KEY=
LOCAL_MODEL_URL=http://localhost:11434
LOCAL_MODEL_NAME=llama3.1:8b
GEMINI_API_KEY=
GEMINI_MODEL=gemini-3.5-flash-lite
```

Do not commit `.env`.

## 3) Start the backend

```powershell
npm run dev
```

The server runs on:

```text
http://127.0.0.1:3001
```

## 4) Test the health endpoint

```powershell
curl http://127.0.0.1:3001/api/health
```

Example response:

```json
{
  "status": "ok",
  "provider": "local",
  "available": false
}
```

## 5) Test the chat endpoint

```powershell
curl -X POST http://127.0.0.1:3001/api/chat \
  -H "Content-Type: application/json" \
  -d '{
    "message": "Explain binary search",
    "topic": "Binary Search",
    "difficulty": "beginner",
    "language": "Java",
    "user_level": "beginner"
  }'
```

## 6) Local AI model setup

If you want to use a local Ollama server, start it and confirm the endpoint is available:

```text
http://localhost:11434
```

Then set:

```env
AI_PROVIDER=local
LOCAL_MODEL_URL=http://localhost:11434
LOCAL_MODEL_NAME=llama3.1:8b
```

If no local model is running, the backend gracefully returns a helpful message instead of crashing.

## 7) Configure Gemini

Set a Gemini API key server-side and choose an enabled model:

```env
AI_PROVIDER=gemini
GEMINI_API_KEY=<server-side-key>
GEMINI_MODEL=gemini-3.5-flash-lite
GEMINI_REQUEST_TIMEOUT_MS=25000
GEMINI_MAX_OUTPUT_TOKENS=2048
```

Verify readiness without exposing the key:

```powershell
curl http://127.0.0.1:3001/api/health/ai/live
```

Do not enable live AI claims until this endpoint reports `ready: true`.

## 8) Add Claude later

When ready for Claude, set:

```env
AI_PROVIDER=claude
ANTHROPIC_API_KEY=your_key_here
```

The architecture supports multiple providers without changing the app routes.

## 8) Connect the frontend

The frontend already points to the backend on port 3001. Ensure the frontend and backend are both running together in development.

## 9) Important security rules

- Never put API keys in the frontend
- Never commit `.env`
- Keep provider credentials server-side only
- Do not print secrets in logs

## 10) Isolated submission execution

Submitted source is never executed by the Express API. A separately started worker runs supported submissions in fresh, restricted Docker containers. The worker listens only on loopback and reports unavailable while Docker Desktop's daemon is stopped.

### Local Docker Desktop setup (Windows)

1. Install and start Docker Desktop using Linux containers. In PowerShell, verify `docker info` returns server details.
2. Pull the supported JDK image once:

   ```powershell
   docker pull eclipse-temurin:21-jdk-jammy
   ```

3. Generate a random token in PowerShell:

   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   ```

   Add the generated value as `JAVA_SANDBOX_TOKEN` in `backend ai\.env`. Keep it server-side and use the same value for both processes.
4. Set these `backend ai\.env` entries:

   ```env
   JAVA_SANDBOX_URL=http://127.0.0.1:3002
   JAVA_SANDBOX_TOKEN=<the generated token>
   JAVA_WORKER_PORT=3002
   ```

5. Start the worker in a separate terminal:

   ```powershell
   npm run worker
   ```

6. Start the existing frontend and API normally. The assignment starter endpoint checks worker health before enabling evaluation.

The worker's `/health` endpoint is public and returns only Docker availability; `/run`, `/execute`, and `/evaluate` remain bearer-token protected. Both the backend and standalone worker load `JAVA_SANDBOX_TOKEN` from this backend `.env` file (unless explicitly overridden by the process environment). When using `npm run dev`, the launcher supplies one shared token to both processes. If execution returns a token-rejection error, verify both processes use the same value and restart them; tokens are never returned by the API or written to logs.

The root `npm run dev` command starts the frontend, API, and isolated worker together. It generates a process-local bearer token when no valid `JAVA_SANDBOX_TOKEN` is configured, so the API and worker share a matching credential. The worker requires Docker Desktop for live execution and binds only to `127.0.0.1`; if Docker is stopped, the health endpoint reports unavailable and submission remains disabled rather than falling back to host execution. It requires a token at least 32 characters long.

Run adapters:

- Java: `eclipse-temurin:21-jdk-jammy`
- C and C++: `gcc:14.2.0`
- Python: `python:3.12-slim`

Java Submit evaluation uses registered fixture entrypoints and hidden test cases. C, C++, and Python Submit evaluation runs the submitted source against the registered fixture stdin contracts. Run mode remains custom-input driven. Unsupported assignments or languages are rejected explicitly rather than simulated.

Assignment-specific Java and non-Java submit metadata is returned as starter templates. C, C++, and Python templates read the fixture's array, scalar, and string fields from stdin before exposing a TODO implementation location.

Each submission gets a disposable container with the fixed JDK image, no network, a read-only root filesystem and source mount, a non-root user, all Linux capabilities dropped, no-new-privileges, a 256 MB memory ceiling, 0.5 CPU, a 64-process limit, bounded output, and an 8-second wall-time limit. Compiler diagnostics are reduced to safe codes and line numbers; runtime output and private test data are not returned to the browser. The container and temporary source directory are removed after each request.

For a trusted remote worker, keep HTTPS and bearer authentication. Plain HTTP is accepted only for loopback addresses. Do not point this setting at a generic code runner or an untrusted URL.

The backend sends `POST {JAVA_SANDBOX_URL}/evaluate` with source, the assignment ID, the requested language, and private test cases. Java requests also include an entrypoint and method name. The public API returns aggregate sample counts and whether additional checks passed; it never returns private fixtures, expected outputs, reference solutions, or raw worker diagnostics. The worker returns either one boolean result per test case, a safe compile-error code and line, or a runtime-error/timeout status. Starter metadata marks evaluation unavailable unless fixtures and a healthy worker are both present. Assignment completion is recorded only after all fixture cases pass.
