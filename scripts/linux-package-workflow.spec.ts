import { expectDesktopArchive } from './desktop-archive-workflow-test.ts'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import yaml from 'js-yaml'
import { describe, expect, it } from 'vitest'

describe('Linux x64 packaging', () => {
  const workflow = yaml.load(readFileSync(resolve(import.meta.dirname, '../.github/workflows/linux-x64-package.yml'), 'utf8')) as {
    on: Record<string, unknown>
    permissions: Record<string, string>
    concurrency: { group: string; 'cancel-in-progress': boolean }
    jobs: Record<string, {
      'runs-on': string[]
      env: Record<string, string>
      steps: Array<{
        id?: string
        name?: string
        if?: string
        uses?: string
        run?: string
        env?: Record<string, string>
        with?: Record<string, unknown>
      }>
    }>
  }

  it('confines packaging to the dedicated Linux x64 runner', () => {
    expect(Object.keys(workflow.on)).toEqual(['workflow_dispatch'])
    expect(workflow.jobs.package!['runs-on']).toEqual(['self-hosted', 'Linux', 'X64', 'dsh-linux-x64-package'])
    expect(workflow.permissions).toEqual({ contents: 'read' })
    expect(workflow.concurrency).toEqual({ group: 'linux-x64-desktop-package', 'cancel-in-progress': false })
    expect(workflow.jobs.package!.env.DSH_DESKTOP_TARGET_PLATFORM).toBe('linux')
    expect(workflow.jobs.package!.env.DSH_DESKTOP_TARGET_ARCH).toBe('x64')
    expect(workflow.jobs.package!.env.PACKAGE_VERSION_MODE)
      .toBe("${{ inputs.version_mode == 'follow-dsh' && 'product' || inputs.version_mode == 'build-number' && 'auto' || inputs.version_mode }}")
    const steps = workflow.jobs.package!.steps
    expect(steps.find(step => step.id === 'checkout')?.with).toMatchObject({ 'persist-credentials': false, clean: true })
    for (const step of steps) expect(step.run ?? '').not.toContain('${{ inputs.')
  })

  it('checks packaging before building and retains one verified installer', () => {
    const steps = workflow.jobs.package!.steps
    const commands = steps.filter(step => step.run?.includes('package:desktop:linux:x64'))
    expect(commands).toHaveLength(2)
    expect(commands[0]!.run).toContain(' --check ')
    for (const step of commands) {
      expect(step.env?.PACKAGE_VERSION).toBe('${{ steps.settings.outputs.version }}')
      expect(step.run).toContain('"$PACKAGE_VERSION"')
    }
    expect(steps.indexOf(steps.find(step => step.id === 'settings')!)).toBeLessThan(steps.indexOf(commands[0]!))
    const uploads = steps.filter(step => step.uses?.startsWith('actions/upload-artifact@'))
    expect(uploads).toHaveLength(1)
    expect(uploads[0]?.if).toBe("always() && steps.checkout.outcome == 'success'")
    const archive = workflow.jobs['upload-artifact']!
    expect(archive['runs-on']).toEqual(['self-hosted', '${{ needs.package.outputs.runner }}'])
    const archived = expectDesktopArchive(archive, 1)
    expect(archive.env.DESKTOP_ARCHIVE_NAME).toBe('linux-x64-verified-${{ needs.package.outputs.version }}-${{ github.run_id }}-${{ needs.package.outputs.attempt }}.zip')
    expect(archived[0]?.with).toMatchObject({ path: '${{ steps.archive.outputs.path }}', 'if-no-files-found': 'error', archive: false, overwrite: true })
  })
})
