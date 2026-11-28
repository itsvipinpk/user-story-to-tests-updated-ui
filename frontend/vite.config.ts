import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const jiraTarget = env.VITE_JIRA_BASE_URL?.replace(/\/$/, '')

  return {
    plugins: [react()],
    server: {
      port: 5173,
      host: true,
      ...(jiraTarget ? {
        proxy: {
          '/jira-api': {
            target: jiraTarget,
            changeOrigin: true,
            rewrite: (path: string) => path.replace(/^\/jira-api/, '')
          }
        }
      } : {})
    }
  }
})