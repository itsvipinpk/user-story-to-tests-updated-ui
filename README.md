# User Story-to-Test Case Generator

The backend uses LangChain's `ChatOpenAI` adapter for OpenAI-compatible chat-completion APIs, including Groq. Provider selection and fallback are configured through the environment; API keys stay on the backend.

## Model configuration

Set the primary model with `LLM_PROVIDER` and `LLM_MODEL`. For backward compatibility, the default provider reads `groq_API_KEY`, `groq_API_BASE`, and `groq_MODEL`. Other providers use `<PROVIDER>_API_KEY` and optionally `<PROVIDER>_API_BASE`, where the provider name is uppercased (for example `OPENAI_API_KEY`).

`LLM_FALLBACK_MODELS` is an optional comma-separated, ordered list of `provider:model` entries. On rate limits (HTTP 429), unavailable models (HTTP 404), transient server errors, and network failures, the router tries the next configured model. Every provider named in the fallback list must have its API key configured.

`LLM_TASK_MODELS_JSON` optionally maps the generation profile selected in the UI to a primary model. For example:

```env
LLM_TASK_MODELS_JSON={"standard":"groq:openai/gpt-oss-20b","comprehensive":"groq:openai/gpt-oss-120b","fast":"groq:openai/gpt-oss-20b"}
```

The profile names are `standard`, `comprehensive`, and `fast`. A profile without an explicit mapping uses `LLM_PROVIDER` and `LLM_MODEL`. All models use the same ordered fallback list. If the selected or fallback provider has no key, the API returns an actionable configuration error; set its `<PROVIDER>_API_KEY` or remove/change that model entry.

Groq reports decommissioned model errors as `model_decommissioned` with HTTP 400. The router recognizes this as an availability failure and tries the next configured model. Check [Groq's current model catalog](https://console.groq.com/docs/models) before setting `LLM_MODEL`; model IDs can be retired.

Model attempts are logged in the backend terminal with the profile, provider/model, selection result, and sanitized fallback reason. Prompts, API keys, and raw provider response headers are not logged.

Copy `.env.example` to `.env`, add credentials for the providers you configure, and run `npm run dev`. The backend and frontend default to port 8090 for the API. If you change the backend port, set `VITE_API_BASE_URL` in `frontend/.env` to the matching API URL (for example `http://localhost:9000/api`) and restart Vite. The example file contains no credentials.

## Persistent conversation memory

The backend uses LangChain's `MongoDBChatMessageHistory` to retain conversation messages in MongoDB. Configure `MONGODB_URI` in the root `.env`; `MONGODB_DB_NAME` defaults to `rag_test_generator`, and `MONGODB_HISTORY_COLLECTION` defaults to `test_case_generation_history`. This dedicated collection stores the LangChain message history and a `generations` entry for each successful request, including the query, generated cases, conversation ID, execution ID, memory record ID, model usage, and generation timestamp. MongoDB must be reachable for generation requests to succeed.

The frontend keeps its conversation ID in local storage so context continues after reloads or browser restarts. Use **New conversation** to start with a fresh ID and empty context.

## Validation

Run `npm run typecheck` at the repository root and `npm run test --workspace=backend` for model selection and fallback tests.
