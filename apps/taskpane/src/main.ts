import './style.css'

import { createApp } from 'vue'

import { installRecovery } from './app-recovery.ts'
import WorkspaceShell from './WorkspaceShell.vue'

const app = createApp(WorkspaceShell)
installRecovery(app)
app.mount('#app')
