import { useState } from 'react'
import { generateTests } from './api'
import { GenerateRequest, GenerateResponse, JiraConnection, JiraUserStory, TestCase } from './types'

function toJiraText(value: unknown): string {
  if (!value) return ''
  if (typeof value === 'string') return value
  if (typeof value !== 'object') return String(value)

  const content = (value as { content?: unknown[] }).content
  if (!Array.isArray(content)) return ''

  return content.map((node) => {
    if (typeof node !== 'object' || node === null) return ''
    const text = (node as { text?: unknown }).text
    if (typeof text === 'string') return text
    return toJiraText(node)
  }).join(' ').replace(/\s+/g, ' ').trim()
}

function App() {
  const [formData, setFormData] = useState<GenerateRequest>({
    storyTitle: '',
    summary: '',
    acceptanceCriteria: '',
    description: '',
    additionalInfo: '',
    taskType: 'standard'
  })
  const [results, setResults] = useState<GenerateResponse | null>(null)
  const [conversationId, setConversationId] = useState<string>(() => {
    const storedId = window.localStorage.getItem('rag-test-generator-conversation-id')
    if (storedId) return storedId

    const newId = window.crypto.randomUUID()
    window.localStorage.setItem('rag-test-generator-conversation-id', newId)
    return newId
  })
  const [isLoading, setIsLoading] = useState<boolean>(false)
  const [error, setError] = useState<string | null>(null)
  const [expandedTestCases, setExpandedTestCases] = useState<Set<string>>(new Set())
  const [jiraConnection, setJiraConnection] = useState<JiraConnection>({
    baseUrl: '',
    projectKey: '',
    email: '',
    apiKey: ''
  })
  const [jiraStories, setJiraStories] = useState<JiraUserStory[]>([])
  const [isJiraConnected, setIsJiraConnected] = useState<boolean>(false)
  const [isConnectingJira, setIsConnectingJira] = useState<boolean>(false)
  const [jiraError, setJiraError] = useState<string | null>(null)
  const [isJiraStoriesCollapsed, setIsJiraStoriesCollapsed] = useState<boolean>(false)

  const toggleTestCaseExpansion = (testCaseId: string) => {
    const newExpanded = new Set(expandedTestCases)
    if (newExpanded.has(testCaseId)) {
      newExpanded.delete(testCaseId)
    } else {
      newExpanded.add(testCaseId)
    }
    setExpandedTestCases(newExpanded)
  }

  const handleInputChange = (field: keyof GenerateRequest, value: string) => {
    setFormData(prev => ({ ...prev, [field]: value }))
  }

  const handleJiraInputChange = (field: keyof JiraConnection, value: string) => {
    setJiraConnection(prev => ({ ...prev, [field]: value }))
  }

  const handleConnectJira = async () => {
    if (!jiraConnection.baseUrl.trim() || !jiraConnection.projectKey.trim() || !jiraConnection.email.trim() || !jiraConnection.apiKey.trim()) {
      setJiraError('Base URL, project key, email ID, and Jira API key are required')
      return
    }

    if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(jiraConnection.projectKey.trim())) {
      setJiraError('Enter a valid Jira project key, such as PROJ or TEAM-1')
      return
    }

    setIsConnectingJira(true)
    setJiraError(null)

    try {
      const enteredBaseUrl = jiraConnection.baseUrl.trim().replace(/\/$/, '')
      const useJiraProxy = Boolean(import.meta.env.VITE_JIRA_BASE_URL)
      const baseUrl = useJiraProxy ? '/jira-api' : enteredBaseUrl
      const projectKey = jiraConnection.projectKey.trim().toUpperCase()
      const jql = `project = "${projectKey}" AND issuetype = Story ORDER BY created DESC`
      const response = await fetch(`${baseUrl}/rest/api/3/search/jql?jql=${encodeURIComponent(jql)}&maxResults=50&fields=summary,description,status,customfield_10016`, {
        headers: {
          Accept: 'application/json',
          Authorization: `Basic ${window.btoa(`${jiraConnection.email.trim()}:${jiraConnection.apiKey}`)}`
        }
      })

      if (!response.ok) {
        const errorData = await response.json().catch(() => null)
        throw new Error(errorData?.errorMessages?.[0] || `Jira request failed with status ${response.status}`)
      }

      const data = await response.json()
      const stories: JiraUserStory[] = (data.issues || []).map((issue: any) => ({
        key: issue.key,
        title: issue.fields?.summary || issue.key,
        summary: issue.fields?.summary || '',
        description: toJiraText(issue.fields?.description),
        acceptanceCriteria: toJiraText(issue.fields?.customfield_10016) || 'Review the acceptance criteria in the Jira issue before generating tests.',
        status: issue.fields?.status?.name || 'Unknown'
      }))

      setJiraStories(stories)
      setIsJiraConnected(true)
    } catch (err) {
      setJiraStories([])
      setJiraError(
        err instanceof TypeError && err.message === 'Failed to fetch'
          ? 'Jira blocked the browser request. Configure VITE_JIRA_BASE_URL in frontend/.env and restart Vite to use the Jira development proxy.'
          : err instanceof Error ? err.message : 'Unable to load Jira user stories'
      )
    } finally {
      setIsConnectingJira(false)
    }
  }

  const handleDisconnectJira = () => {
    setIsJiraConnected(false)
    setJiraStories([])
    setJiraError(null)
    setIsJiraStoriesCollapsed(false)
  }

  const handleSelectJiraStory = (story: JiraUserStory) => {
    setFormData(prev => ({
      ...prev,
      storyTitle: story.title,
      summary: story.summary,
      description: story.description,
      acceptanceCriteria: story.acceptanceCriteria
    }))
    setResults(null)
    setError(null)
    setExpandedTestCases(new Set())
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!formData.storyTitle.trim() || !formData.acceptanceCriteria.trim()) {
      setError('Story Title and Acceptance Criteria are required')
      return
    }

    setIsLoading(true)
    setError(null)

    try {
      const response = await generateTests({ ...formData, conversationId })
      setResults(response)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate tests')
    } finally {
      setIsLoading(false)
    }
  }

  const handleReset = () => {
    setResults(null)
    setError(null)
    setExpandedTestCases(new Set())
  }

  const handleNewConversation = () => {
    const newId = window.crypto.randomUUID()
    window.localStorage.setItem('rag-test-generator-conversation-id', newId)
    setConversationId(newId)
    handleReset()
  }

  return (
    <div>
      <style>{`
        * {
          box-sizing: border-box;
          margin: 0;
          padding: 0;
        }

        :root {
          --bg: #f4f7f3;
          --surface: #ffffff;
          --border: #e3e8e0;
          --text: #1f2a24;
          --muted: #6b7a72;
          --brand: #00c853;
          --brand-dark: #009624;
          --brand-darker: #00791d;
          --brand-soft: #e6f7ec;
        }

        body {
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', sans-serif;
          color: var(--text);
          line-height: 1.6;
          min-height: 100vh;
          background:
            radial-gradient(900px 500px at 8% -8%, rgba(0,200,83,0.14), transparent 55%),
            radial-gradient(700px 400px at 100% 0%, rgba(0,200,83,0.08), transparent 50%),
            var(--bg);
          background-attachment: fixed;
        }

        @keyframes fadeUp {
          from { opacity: 0; transform: translateY(14px); }
          to { opacity: 1; transform: translateY(0); }
        }

        @keyframes floatGlow {
          0%, 100% { transform: translateY(0); }
          50% { transform: translateY(-6px); }
        }

        @keyframes spin { to { transform: rotate(360deg); } }

        .container {
          max-width: 95%;
          width: 100%;
          margin: 0 auto;
          padding: 24px;
          min-height: 100vh;
        }

        @media (min-width: 768px) { .container { max-width: 92%; padding: 36px; } }
        @media (min-width: 1024px) { .container { max-width: 90%; padding: 44px; } }
        @media (min-width: 1600px) { .container { max-width: 1600px; padding: 52px; } }

        .header {
          text-align: center;
          margin-bottom: 40px;
          animation: fadeUp 0.6s ease both;
        }

        .badge-pill {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          padding: 6px 14px;
          border-radius: 999px;
          background: var(--brand-soft);
          border: 1px solid rgba(0,200,83,0.35);
          color: var(--brand-darker);
          font-size: 13px;
          font-weight: 600;
          margin-bottom: 18px;
        }

        .badge-dot {
          width: 8px; height: 8px; border-radius: 50%;
          background: var(--brand);
          box-shadow: 0 0 12px var(--brand);
          animation: floatGlow 2.4s ease-in-out infinite;
        }

        .title {
          font-size: clamp(2.1rem, 5vw, 3.2rem);
          font-weight: 800;
          letter-spacing: -0.02em;
          color: var(--text);
          margin-bottom: 12px;
        }
        .title .accent { color: var(--brand-dark); }

        .subtitle {
          color: var(--muted);
          font-size: 1.05rem;
          max-width: 560px;
          margin: 0 auto;
        }

        .jira-panel {
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: 18px;
          padding: 24px;
          margin-bottom: 26px;
          box-shadow: 0 10px 30px rgba(31,42,36,0.06);
          animation: fadeUp 0.6s ease 0.04s both;
        }

        .jira-panel-header {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          gap: 20px;
          margin-bottom: 18px;
        }

        .jira-panel-title {
          color: var(--text);
          font-size: 1.2rem;
          font-weight: 750;
          margin-bottom: 4px;
        }

        .jira-panel-subtitle {
          color: var(--muted);
          font-size: 13.5px;
        }

        .jira-status {
          display: inline-flex;
          align-items: center;
          gap: 7px;
          color: var(--brand-darker);
          background: var(--brand-soft);
          border: 1px solid rgba(0,200,83,0.3);
          padding: 6px 11px;
          border-radius: 999px;
          font-size: 12px;
          font-weight: 700;
          white-space: nowrap;
        }

        .jira-status-dot {
          width: 7px;
          height: 7px;
          border-radius: 50%;
          background: var(--brand);
        }

        .jira-fields {
          display: grid;
          grid-template-columns: 1.2fr 0.75fr 1fr 1fr auto;
          gap: 12px;
          align-items: end;
        }

        .jira-field { min-width: 0; }

        .jira-field .form-label { margin-bottom: 6px; }

        .jira-connect-btn, .jira-disconnect-btn, .jira-story-btn {
          border: none;
          border-radius: 10px;
          padding: 11px 16px;
          font-size: 13px;
          font-weight: 700;
          cursor: pointer;
          transition: transform 0.15s ease, box-shadow 0.2s ease, filter 0.2s;
          white-space: nowrap;
        }

        .jira-connect-btn {
          color: #fff;
          background: linear-gradient(120deg, var(--brand), var(--brand-dark));
          box-shadow: 0 6px 16px rgba(0,200,83,0.28);
        }

        .jira-connect-btn:hover:not(:disabled), .jira-disconnect-btn:hover, .jira-story-btn:hover {
          transform: translateY(-1px);
          filter: brightness(1.03);
        }

        .jira-connect-btn:disabled { cursor: not-allowed; opacity: 0.65; }

        .jira-disconnect-btn {
          color: var(--brand-darker);
          background: var(--brand-soft);
          border: 1px solid rgba(0,200,83,0.3);
        }

        .jira-error {
          color: #b3261e;
          font-size: 13px;
          margin-top: 12px;
        }

        .jira-stories {
          border-top: 1px solid var(--border);
          margin-top: 20px;
          padding-top: 18px;
        }

        .jira-stories-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 12px;
          margin-bottom: 12px;
        }

        .jira-stories-heading {
          display: flex;
          align-items: center;
          gap: 10px;
          min-width: 0;
        }

        .jira-stories-title {
          color: var(--text);
          font-size: 14px;
          font-weight: 700;
        }

        .jira-stories-toggle {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 28px;
          height: 28px;
          color: var(--brand-darker);
          background: var(--brand-soft);
          border: 1px solid rgba(0,200,83,0.3);
          border-radius: 8px;
          cursor: pointer;
          transition: transform 0.2s ease, background 0.2s ease;
        }

        .jira-stories-toggle:hover {
          background: #d6f2df;
        }

        .jira-stories-toggle-icon {
          font-size: 11px;
          transition: transform 0.2s ease;
        }

        .jira-stories-toggle-icon.collapsed {
          transform: rotate(-90deg);
        }

        .jira-story-list {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 12px;
        }

        .jira-story {
          display: flex;
          flex-direction: column;
          gap: 10px;
          padding: 15px;
          background: #fbfdfa;
          border: 1px solid var(--border);
          border-radius: 12px;
        }

        .jira-story-meta {
          display: flex;
          justify-content: space-between;
          gap: 8px;
          align-items: center;
        }

        .jira-story-key {
          color: var(--brand-darker);
          font-size: 12px;
          font-weight: 800;
        }

        .jira-story-status {
          color: var(--muted);
          font-size: 11px;
          font-weight: 600;
        }

        .jira-story-name {
          color: var(--text);
          font-size: 14px;
          font-weight: 700;
          line-height: 1.35;
        }

        .jira-story-summary {
          color: var(--muted);
          font-size: 12.5px;
          line-height: 1.45;
          flex: 1;
        }

        .jira-story-btn {
          color: var(--brand-darker);
          background: #fff;
          border: 1px solid rgba(0,200,83,0.35);
          align-self: flex-start;
        }

        .jira-empty {
          color: var(--muted);
          font-size: 13px;
          padding: 12px 0 2px;
        }

        @media (max-width: 900px) {
          .jira-fields { grid-template-columns: 1fr 1fr; }
          .jira-connect-btn, .jira-disconnect-btn { width: 100%; }
          .jira-story-list { grid-template-columns: 1fr; }
        }

        @media (max-width: 560px) {
          .jira-panel-header { flex-direction: column; }
          .jira-fields { grid-template-columns: 1fr; }
        }

        /* Side-by-side workspace — always two columns on desktop */
        .workspace {
          display: grid;
          grid-template-columns: 1fr;
          gap: 26px;
          align-items: start;
        }
        @media (min-width: 1024px) {
          .workspace {
            grid-template-columns: minmax(440px, 520px) 1fr;
          }
        }
        @media (min-width: 1600px) {
          .workspace {
            grid-template-columns: minmax(520px, 600px) 1fr;
          }
        }

        .form-container {
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: 18px;
          padding: 24px;
          box-shadow: 0 10px 30px rgba(31,42,36,0.06);
          animation: fadeUp 0.6s ease 0.08s both;
        }
        @media (min-width: 1024px) {
          .form-container {
            position: sticky;
            top: 24px;
          }
        }

        .form-group { margin-bottom: 16px; }
        .form-group:last-of-type { margin-bottom: 0; }

        .form-label {
          display: block;
          font-weight: 600;
          margin-bottom: 8px;
          color: var(--text);
          font-size: 14px;
        }
        .form-label .req { color: var(--brand-dark); margin-left: 3px; }

        .form-input, .form-textarea {
          width: 100%;
          padding: 12px 14px;
          border: 1px solid var(--border);
          border-radius: 11px;
          font-size: 14px;
          color: var(--text);
          background: #fbfdfa;
          transition: border-color 0.2s, box-shadow 0.2s, background 0.2s;
          font-family: inherit;
        }

        .form-input::placeholder, .form-textarea::placeholder { color: #9aa89f; }

        .form-input:focus, .form-textarea:focus {
          outline: none;
          border-color: var(--brand);
          background: #fff;
          box-shadow: 0 0 0 4px rgba(0,200,83,0.18);
        }

        .form-textarea { resize: none; min-height: 96px; }
        .form-textarea.tall { min-height: 120px; }

        .button-group {
          display: flex;
          gap: 12px;
          margin-top: 20px;
        }

        .submit-btn, .reset-btn {
          flex: 1;
          background: linear-gradient(120deg, var(--brand), var(--brand-dark));
          color: #fff;
          border: none;
          padding: 13px 28px;
          border-radius: 12px;
          font-size: 15px;
          font-weight: 700;
          letter-spacing: 0.02em;
          cursor: pointer;
          transition: transform 0.15s ease, box-shadow 0.25s ease, filter 0.2s;
          box-shadow: 0 8px 22px rgba(0,200,83,0.35);
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 10px;
        }

        .submit-btn {
          margin-top: 0;
          width: 100%;
        }

        .reset-btn {
          margin-top: 0;
        }

        .submit-btn:hover:not(:disabled), .reset-btn:hover:not(:disabled) {
          transform: translateY(-2px);
          box-shadow: 0 14px 30px rgba(0,200,83,0.45);
          filter: brightness(1.03);
        }
        .submit-btn:active:not(:disabled) { transform: translateY(0); }

        .submit-btn:disabled {
          cursor: not-allowed;
          background: #c6d4bb;
          box-shadow: none;
        }

        .btn-spinner {
          width: 16px; height: 16px;
          border: 2px solid rgba(255,255,255,0.5);
          border-top-color: #fff;
          border-radius: 50%;
          animation: spin 0.7s linear infinite;
        }

        .output-col { min-width: 0; }

        .error-banner {
          background: #fdeceb;
          border: 1px solid #f5c2be;
          color: #b3261e;
          padding: 14px 18px;
          border-radius: 12px;
          margin-bottom: 20px;
          display: flex;
          align-items: center;
          gap: 10px;
          animation: fadeUp 0.3s ease both;
        }

        .placeholder-card {
          background:
            radial-gradient(400px 200px at 50% 0%, rgba(0,200,83,0.08), transparent 70%),
            var(--surface);
          border: 1px dashed rgba(0,200,83,0.45);
          border-radius: 18px;
          padding: 72px 34px;
          text-align: center;
          color: var(--muted);
          min-height: 420px;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          animation: fadeUp 0.5s ease both;
        }
        .placeholder-icon {
          width: 76px;
          height: 76px;
          border-radius: 20px;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 36px;
          background: var(--brand-soft);
          border: 1px solid rgba(0,200,83,0.35);
          margin-bottom: 20px;
          animation: floatGlow 3s ease-in-out infinite;
        }
        .placeholder-title {
          font-size: 1.25rem;
          font-weight: 700;
          color: var(--text);
          margin-bottom: 8px;
        }
        .placeholder-text { max-width: 360px; font-size: 14.5px; }
        .placeholder-hints {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          justify-content: center;
          margin-top: 22px;
        }
        .placeholder-hints .meta-chip { background: #f3f6ef; }

        .loading {
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: 18px;
          text-align: center;
          padding: 56px 30px;
          color: var(--muted);
          font-size: 16px;
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 16px;
          box-shadow: 0 10px 30px rgba(31,42,36,0.06);
        }
        .loading .big-spinner {
          width: 42px; height: 42px;
          border: 3px solid rgba(0,200,83,0.2);
          border-top-color: var(--brand-dark);
          border-radius: 50%;
          animation: spin 0.8s linear infinite;
        }

        .results-container {
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: 18px;
          padding: 30px;
          box-shadow: 0 10px 30px rgba(31,42,36,0.06);
          animation: fadeUp 0.5s ease both;
        }

        .results-header {
          margin-bottom: 20px;
          padding-bottom: 18px;
          border-bottom: 1px solid var(--border);
        }

        .results-title {
          font-size: 1.5rem;
          font-weight: 700;
          color: var(--text);
          margin-bottom: 12px;
        }

        .results-meta { display: flex; flex-wrap: wrap; gap: 8px; }
        .meta-chip {
          font-size: 12.5px;
          overflow-wrap: anywhere;
          color: var(--brand-darker);
          background: var(--brand-soft);
          border: 1px solid rgba(0,200,83,0.3);
          padding: 5px 12px;
          border-radius: 999px;
          font-weight: 600;
        }

        .table-container { overflow-x: auto; border-radius: 12px; }

        .results-table {
          width: 100%;
          border-collapse: separate;
          border-spacing: 0;
          margin-top: 6px;
        }

        .results-table th {
          background: #f6f9f2;
          font-weight: 700;
          color: var(--muted);
          text-transform: uppercase;
          font-size: 11.5px;
          letter-spacing: 0.06em;
          padding: 13px 14px;
          text-align: left;
          border-bottom: 1px solid var(--border);
        }

        .results-table td {
          padding: 14px;
          text-align: left;
          border-bottom: 1px solid #eef1ec;
          color: var(--text);
          font-size: 14px;
          vertical-align: top;
        }

        .results-table tbody tr.row-main { transition: background 0.15s; }
        .results-table tbody tr.row-main:hover { background: #f7faf3; }

        .cat-badge {
          display: inline-flex;
          align-items: center;
          padding: 4px 12px;
          border-radius: 999px;
          font-size: 12px;
          font-weight: 600;
          border: 1px solid transparent;
          text-transform: capitalize;
        }
        .category-positive { color: #1f8a4c; background: #e6f6ec; border-color: #b7e4c7; }
        .category-negative { color: #c0392b; background: #fdecea; border-color: #f5c2be; }
        .category-edge { color: #b8860b; background: #fcf3d9; border-color: #f0dca0; }
        .category-authorization { color: #7d3cc0; background: #f3e9fb; border-color: #ddc6f2; }
        .category-non-functional { color: #2b6cb0; background: #e7f0fa; border-color: #c0d8f0; }

        .test-case-id {
          cursor: pointer;
          color: var(--brand-darker);
          font-weight: 700;
          padding: 6px 10px;
          border-radius: 8px;
          transition: background-color 0.2s;
          display: inline-flex;
          align-items: center;
          gap: 8px;
        }
        .test-case-id:hover { background: var(--brand-soft); }
        .test-case-id.expanded { background: var(--brand-soft); }

        .expand-icon {
          font-size: 9px;
          transition: transform 0.2s;
          color: var(--muted);
        }
        .expand-icon.expanded { transform: rotate(90deg); color: var(--brand-dark); }

        .expanded-details {
          margin-top: 8px;
          background: #f8faf5;
          border: 1px solid var(--border);
          border-radius: 12px;
          padding: 20px;
          animation: fadeUp 0.3s ease both;
        }

        .details-title { margin-bottom: 16px; color: var(--text); font-size: 15px; font-weight: 700; }

        .step-item {
          background: #fff;
          border: 1px solid var(--border);
          border-radius: 10px;
          padding: 14px;
          margin-bottom: 10px;
          transition: border-color 0.2s, box-shadow 0.2s;
        }
        .step-item:hover {
          border-color: var(--brand);
          box-shadow: 0 4px 12px rgba(0,200,83,0.15);
        }

        .step-header {
          display: grid;
          grid-template-columns: 70px 1fr 1fr 1fr;
          gap: 15px;
          align-items: start;
        }

        .step-id {
          font-weight: 700;
          color: #fff;
          background: linear-gradient(120deg, var(--brand), var(--brand-dark));
          padding: 5px 8px;
          border-radius: 8px;
          text-align: center;
          font-size: 12px;
        }
        .step-description { color: var(--text); line-height: 1.5; font-size: 13.5px; }
        .step-test-data { color: var(--muted); font-style: italic; font-size: 13px; }
        .step-expected { color: #1f8a4c; font-weight: 500; font-size: 13px; }

        .step-labels {
          display: grid;
          grid-template-columns: 70px 1fr 1fr 1fr;
          gap: 15px;
          margin-bottom: 12px;
          font-weight: 700;
          color: var(--muted);
          font-size: 11px;
          text-transform: uppercase;
          letter-spacing: 0.06em;
        }
      `}</style>

      <div className="container">
        <div className="header">
          <span className="badge-pill">
            <span className="badge-dot"></span>
            AI-Powered Test Generation
          </span>
          <h1 className="title">User Story to <span className="accent">Tests</span></h1>
          <p className="subtitle">Turn user stories into comprehensive, structured test cases in seconds.</p>
        </div>

        <section className="jira-panel" aria-labelledby="jira-panel-title">
          <div className="jira-panel-header">
            <div>
              <h2 id="jira-panel-title" className="jira-panel-title">Connect Jira</h2>
              <p className="jira-panel-subtitle">Connect your workspace to choose a user story for test generation.</p>
            </div>
            {isJiraConnected && (
              <span className="jira-status">
                <span className="jira-status-dot"></span>
                Jira connected
              </span>
            )}
          </div>

          {!isJiraConnected ? (
            <>
              <div className="jira-fields">
                <div className="jira-field">
                  <label htmlFor="jiraBaseUrl" className="form-label">Base URL</label>
                  <input
                    id="jiraBaseUrl"
                    type="url"
                    className="form-input"
                    value={jiraConnection.baseUrl}
                    onChange={(e) => handleJiraInputChange('baseUrl', e.target.value)}
                    placeholder="https://your-team.atlassian.net"
                    spellCheck={false}
                  />
                </div>
                <div className="jira-field">
                  <label htmlFor="jiraProjectKey" className="form-label">Project key</label>
                  <input
                    id="jiraProjectKey"
                    type="text"
                    className="form-input"
                    value={jiraConnection.projectKey}
                    onChange={(e) => handleJiraInputChange('projectKey', e.target.value)}
                    placeholder="e.g. PROJ"
                    spellCheck={false}
                    autoCapitalize="characters"
                  />
                </div>
                <div className="jira-field">
                  <label htmlFor="jiraEmail" className="form-label">Email ID</label>
                  <input
                    id="jiraEmail"
                    type="email"
                    className="form-input"
                    value={jiraConnection.email}
                    onChange={(e) => handleJiraInputChange('email', e.target.value)}
                    placeholder="you@company.com"
                    spellCheck={false}
                  />
                </div>
                <div className="jira-field">
                  <label htmlFor="jiraApiKey" className="form-label">Jira API key</label>
                  <input
                    id="jiraApiKey"
                    type="password"
                    className="form-input"
                    value={jiraConnection.apiKey}
                    onChange={(e) => handleJiraInputChange('apiKey', e.target.value)}
                    placeholder="Enter API key"
                    spellCheck={false}
                  />
                </div>
                <button
                  type="button"
                  className="jira-connect-btn"
                  onClick={handleConnectJira}
                  disabled={isConnectingJira}
                >
                  {isConnectingJira ? 'Connecting...' : 'Connect Jira'}
                </button>
              </div>
              {jiraError && <p className="jira-error" role="alert">{jiraError}</p>}
            </>
          ) : (
            <>
              <div className="jira-fields">
                <div className="jira-field">
                  <span className="form-label">Connected workspace</span>
                  <div className="form-input">{jiraConnection.baseUrl}</div>
                </div>
                <div className="jira-field">
                  <span className="form-label">Connected account</span>
                  <div className="form-input">{jiraConnection.email}</div>
                </div>
                <div className="jira-field">
                  <span className="form-label">Project</span>
                  <div className="form-input">{jiraConnection.projectKey.toUpperCase()}</div>
                </div>
                <button type="button" className="jira-disconnect-btn" onClick={handleDisconnectJira}>
                  Disconnect
                </button>
              </div>
              <div className="jira-stories">
                <div className="jira-stories-header">
                  <div className="jira-stories-heading">
                    <button
                      type="button"
                      className="jira-stories-toggle"
                      onClick={() => setIsJiraStoriesCollapsed(prev => !prev)}
                      aria-expanded={!isJiraStoriesCollapsed}
                      aria-controls="jira-story-list"
                      aria-label={isJiraStoriesCollapsed ? 'Expand Jira user stories' : 'Collapse Jira user stories'}
                      title={isJiraStoriesCollapsed ? 'Expand user stories' : 'Collapse user stories'}
                    >
                      <span className={`jira-stories-toggle-icon ${isJiraStoriesCollapsed ? 'collapsed' : ''}`}>▼</span>
                    </button>
                    <h3 className="jira-stories-title">User stories from {jiraConnection.projectKey.toUpperCase()}</h3>
                  </div>
                  <span className="meta-chip">{jiraStories.length} available</span>
                </div>
                {!isJiraStoriesCollapsed && (
                  <div id="jira-story-list" className="jira-story-list">
                    {jiraStories.length > 0 ? jiraStories.map((story) => (
                      <article key={story.key} className="jira-story">
                        <div className="jira-story-meta">
                          <span className="jira-story-key">{story.key}</span>
                          <span className="jira-story-status">{story.status}</span>
                        </div>
                        <h4 className="jira-story-name">{story.title}</h4>
                        <p className="jira-story-summary">{story.summary}</p>
                        <button type="button" className="jira-story-btn" onClick={() => handleSelectJiraStory(story)}>
                          Use this story
                        </button>
                      </article>
                    )) : (
                      <p className="jira-empty">No Story issues were found in this project.</p>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </section>

        <div className="workspace">
          <form onSubmit={handleSubmit} className="form-container">
            <div className="form-group">
              <label htmlFor="storyTitle" className="form-label">
                Story Title <span className="req">*</span>
              </label>
              <input
                type="text"
                id="storyTitle"
                className="form-input"
                value={formData.storyTitle}
                onChange={(e) => handleInputChange('storyTitle', e.target.value)}
                placeholder="Enter the user story title..."
                required
                spellCheck={false}
                data-gramm="false"
                data-gramm_editor="false"
                data-enable-grammarly="false"
              />
            </div>

            <div className="form-group">
              <label htmlFor="summary" className="form-label">
                Summary
              </label>
              <textarea
                id="summary"
                className="form-textarea tall"
                value={formData.summary}
                onChange={(e) => handleInputChange('summary', e.target.value)}
                placeholder="Provide a brief summary of the user story..."
                spellCheck={false}
                data-gramm="false"
                data-gramm_editor="false"
                data-enable-grammarly="false"
              />
            </div>

            <div className="form-group">
              <label htmlFor="description" className="form-label">
                Description
              </label>
              <textarea
                id="description"
                className="form-textarea tall"
                value={formData.description}
                onChange={(e) => handleInputChange('description', e.target.value)}
                placeholder="Additional description (optional)..."
                spellCheck={false}
                data-gramm="false"
                data-gramm_editor="false"
                data-enable-grammarly="false"
              />
            </div>

            <div className="form-group">
              <label htmlFor="acceptanceCriteria" className="form-label">
                Acceptance Criteria <span className="req">*</span>
              </label>
              <textarea
                id="acceptanceCriteria"
                className="form-textarea tall"
                value={formData.acceptanceCriteria}
                onChange={(e) => handleInputChange('acceptanceCriteria', e.target.value)}
                placeholder="Enter the acceptance criteria..."
                required
                spellCheck={false}
                data-gramm="false"
                data-gramm_editor="false"
                data-enable-grammarly="false"
              />
            </div>

            <div className="form-group">
              <label htmlFor="additionalInfo" className="form-label">
                Additional Info
              </label>
              <textarea
                id="additionalInfo"
                className="form-textarea"
                value={formData.additionalInfo}
                onChange={(e) => handleInputChange('additionalInfo', e.target.value)}
                placeholder="Any additional information (optional)..."
                spellCheck={false}
                data-gramm="false"
                data-gramm_editor="false"
                data-enable-grammarly="false"
              />
            </div>

            <div className="form-group">
              <label htmlFor="taskType" className="form-label">
                Generation profile
              </label>
              <select
                id="taskType"
                className="form-input"
                value={formData.taskType}
                onChange={(e) => handleInputChange('taskType', e.target.value)}
              >
                <option value="standard">Standard</option>
                <option value="comprehensive">Comprehensive</option>
                <option value="fast">Fast</option>
              </select>
            </div>

            <div className="button-group">
              <button
                type="submit"
                className="submit-btn"
                disabled={isLoading}
              >
                {isLoading && <span className="btn-spinner"></span>}
                {isLoading ? 'Generating...' : '✨ Generate Test Cases'}
              </button>
              {results && (
                <button
                  type="button"
                  className="reset-btn"
                  onClick={handleReset}
                  disabled={isLoading}
                >
                  🔄 Reset
                </button>
              )}
              <button
                type="button"
                className="reset-btn"
                onClick={handleNewConversation}
                disabled={isLoading}
              >
                New conversation
              </button>
            </div>
          </form>

          <div className="output-col">
              {error && (
                <div className="error-banner">
                  <span>⚠️</span>
                  {error}
                </div>
              )}

              {isLoading && (
                <div className="loading">
                  <span className="big-spinner"></span>
                  Generating test cases...
                </div>
              )}

              {!isLoading && !results && !error && (
                <div className="placeholder-card">
                  <div className="placeholder-icon">🧪</div>
                  <div className="placeholder-title">Your test cases will appear here</div>
                  <p className="placeholder-text">
                    Fill in the story details on the left and hit Generate. We'll craft
                    positive, negative, edge, and more test cases for you.
                  </p>
                  <div className="placeholder-hints">
                    <span className="meta-chip">Positive</span>
                    <span className="meta-chip">Negative</span>
                    <span className="meta-chip">Edge</span>
                    <span className="meta-chip">Authorization</span>
                  </div>
                </div>
              )}

              {!isLoading && results && (
                <div className="results-container">
                  <div className="results-header">
                    <h2 className="results-title">Generated Test Cases</h2>
                    <div className="results-meta">
                      <span className="meta-chip">{results.cases.length} test case(s)</span>
                      {results.model && <span className="meta-chip">Model: {results.model}</span>}
                      {results.promptTokens > 0 && (
                        <span className="meta-chip">Tokens: {results.promptTokens + results.completionTokens}</span>
                      )}
                      <span className="meta-chip">Conversation: {results.conversationId}</span>
                      <span className="meta-chip">Execution: {results.executionId}</span>
                      <span className="meta-chip">Memory record: {results.memoryRecordId}</span>
                      <span className="meta-chip">Generated: {new Date(results.generatedAt).toLocaleString()}</span>
                    </div>
                  </div>

                  <div className="table-container">
                    <table className="results-table">
                      <thead>
                        <tr>
                          <th>Test Case ID</th>
                          <th>Title</th>
                          <th>Category</th>
                          <th>Expected Result</th>
                        </tr>
                      </thead>
                      <tbody>
                        {results.cases.map((testCase: TestCase) => (
                          <>
                            <tr key={testCase.id} className="row-main">
                              <td>
                                <div
                                  className={`test-case-id ${expandedTestCases.has(testCase.id) ? 'expanded' : ''}`}
                                  onClick={() => toggleTestCaseExpansion(testCase.id)}
                                >
                                  <span className={`expand-icon ${expandedTestCases.has(testCase.id) ? 'expanded' : ''}`}>
                                    ▶
                                  </span>
                                  {testCase.id}
                                </div>
                              </td>
                              <td>{testCase.title}</td>
                              <td>
                                <span className={`cat-badge category-${testCase.category.toLowerCase()}`}>
                                  {testCase.category}
                                </span>
                              </td>
                              <td>{testCase.expectedResult}</td>
                            </tr>
                            {expandedTestCases.has(testCase.id) && (
                              <tr key={`${testCase.id}-details`}>
                                <td colSpan={4}>
                                  <div className="expanded-details">
                                    <h4 className="details-title">Test Steps for {testCase.id}</h4>
                                    <div className="step-labels">
                                      <div>Step ID</div>
                                      <div>Step Description</div>
                                      <div>Test Data</div>
                                      <div>Expected Result</div>
                                    </div>
                                    {testCase.steps.map((step, index) => (
                                      <div key={index} className="step-item">
                                        <div className="step-header">
                                          <div className="step-id">S{String(index + 1).padStart(2, '0')}</div>
                                          <div className="step-description">{step}</div>
                                          <div className="step-test-data">{testCase.testData || 'N/A'}</div>
                                          <div className="step-expected">
                                            {index === testCase.steps.length - 1 ? testCase.expectedResult : 'Step completed successfully'}
                                          </div>
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                </td>
                              </tr>
                            )}
                          </>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
        </div>
      </div>
    </div>
  )
}

export default App
