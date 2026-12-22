import { readFileSync } from 'node:fs'

const { engines, packageManager } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const agent = process.env.npm_config_user_agent ?? ''

if (process.versions.node !== engines.node || !agent.startsWith(`pnpm/${engines.pnpm} `)) {
  console.error(`Use Node.js ${engines.node} and ${packageManager}. See README.md for setup instructions.`)
  process.exit(1)
}

for (const filename of ['.node-version', '.nvmrc']) {
  if (readFileSync(new URL(`../${filename}`, import.meta.url), 'utf8').trim() !== engines.node) {
    console.error(`${filename} must match package.json engines.node (${engines.node}).`)
    process.exit(1)
  }
}
