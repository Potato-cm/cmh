/** MCP resource ownership in the shipped Desktop composition. */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { composeEntries, loadProfileDirectory } from '@deepseek-ai/dsh-app-boot'
import { createPluginProfile } from '../src/project-manager.ts'

it('seeds a new profile with SIM login defaults without overwriting an existing patch', () => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-desktop-profile-sim-'))
  try {
    const profileDir = join(home, 'profiles', 'desktop')
    const patchPath = join(profileDir, 'cordis.patch.yml')
    createPluginProfile(profileDir)
    const patch = readFileSync(patchPath, 'utf8')
    expect(patch).toContain('id: mobilework-account')
    expect(patch).toContain('baseUrl: http://172.16.251.159:9070/mw2yunxi/rbacmgr/api')
    expect(patch).toContain('clientId: "862399690438881280"')

    const customPatch = '- id: webserver\n  config:\n    port: 0\n'
    writeFileSync(patchPath, customPatch)
    createPluginProfile(profileDir)
    expect(readFileSync(patchPath, 'utf8')).toBe(customPatch)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

it('retains one shared resource consumer in the Desktop Web profile', () => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-desktop-profile-mcp-'))
  try {
    const profileDir = join(home, 'profiles', 'desktop')
    createPluginProfile(profileDir)
    const installAnchor = fileURLToPath(new URL('../../cli/package.json', import.meta.url))
    const profile = loadProfileDirectory('dsh desktop', profileDir, installAnchor)
    const warnings: string[] = []
    const rows = composeEntries([
      ...profile.layers.map(layer => layer.patches),
      profile.patches,
    ], message => warnings.push(message))

    expect(rows.filter(row => row.name === '@deepseek-ai/dsh-mcp-resources')).toEqual([
      { id: 'mcp-resources', name: '@deepseek-ai/dsh-mcp-resources' },
    ])
    expect(rows.filter(row => row.name === '@deepseek-ai/dsh-mcp-client')).toEqual([])
    expect(rows.find(row => row.id === 'webserver')).toMatchObject({ name: '@deepseek-ai/dsh-host-webserver' })
    expect(rows.find(row => row.id === 'webserver')?.disabled).not.toBe(true)
    expect(warnings).toEqual([])
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
