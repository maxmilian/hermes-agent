import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { group } from '@/components/pane-shell/tree/model'
import { $layoutTree, noteActiveTreeGroup } from '@/components/pane-shell/tree/store'
import { $pinnedSessionIds } from '@/store/layout'
import { $selectedStoredSessionId, setSessions } from '@/store/session'
import { makeSessionInfo } from '@/test/session-info'

// The rebindable `session.archive` / `session.togglePin` hotkeys act on the
// session the user is looking at (#160136): a focused `session-tile:<id>` pane
// in a second tab or split, not the main tab's route selection. Mount the real
// controller with the real layout and focus stores, and take the two actions
// it hands to `useKeybinds`.
type KeybindActions = { archiveSelectedSession: () => void; toggleSelectedPin: () => void }

const fixture = vi.hoisted(() => ({
  actions: null as KeybindActions | null,
  archiveSession: vi.fn(async (_id: string) => undefined)
}))

vi.mock('../gateway/hooks/use-gateway-request', () => ({
  useGatewayRequest: () => ({
    connectionRef: { current: null },
    gateway: null,
    gatewayRef: { current: null },
    requestGateway: vi.fn()
  })
}))
vi.mock('../session/hooks/use-prompt-actions', () => ({ usePromptActions: () => ({ submitText: vi.fn() }) }))
vi.mock('@/components/boot-failure-overlay', () => ({ StartupOverlay: () => null }))
vi.mock('@/components/confirm-host', () => ({ ConfirmHost: () => null }))
vi.mock('@/components/desktop-install-overlay', () => ({ DesktopInstallOverlay: () => null }))
vi.mock('@/components/find-bar', () => ({ FindBar: () => null }))
vi.mock('@/components/gateway-connecting-overlay', () => ({ GatewayConnectingOverlay: () => null }))
vi.mock('@/components/notifications', () => ({ NotificationStack: () => null }))
vi.mock('@/components/onboarding', () => ({ DesktopOnboardingOverlay: () => null }))
vi.mock('@/components/pet/floating-pet', () => ({ FloatingPet: () => null }))
vi.mock('@/components/remote-display-banner', () => ({ RemoteDisplayBanner: () => null }))
vi.mock('@/components/send-diagnostics-dialog', () => ({ SendDiagnosticsHost: () => null }))
vi.mock('@/components/tips', () => ({ TipHost: () => null }))
vi.mock('../command-palette', () => ({ CommandPalette: () => null }))
vi.mock('../model-picker-overlay', () => ({ ModelPickerOverlay: () => null }))
vi.mock('../model-visibility-overlay', () => ({ ModelVisibilityOverlay: () => null }))
vi.mock('../pet-generate/pet-generate-overlay', () => ({ PetGenerateOverlay: () => null }))
vi.mock('../right-sidebar/file-actions', () => ({ FileActionDialogs: () => null }))
vi.mock('../right-sidebar/files/remote-picker', () => ({ RemoteFolderPicker: () => null }))
vi.mock('../right-sidebar/terminal/persistent', () => ({ PersistentTerminal: () => null }))
vi.mock('../session-import', () => ({ SessionImportView: () => null }))
vi.mock('../session-picker-overlay', () => ({ SessionPickerOverlay: () => null }))
vi.mock('../session-switcher', () => ({ SessionSwitcher: () => null }))
vi.mock('../settings/plugin-install-modal', () => ({ PluginInstallModal: () => null }))
vi.mock('../shell/titlebar-controls', () => ({ TitlebarControls: () => null }))
vi.mock('../updates-overlay', () => ({ UpdatesOverlay: () => null }))
vi.mock('./mcp-install-deeplink-dialog', () => ({ McpInstallDeepLinkDialog: () => null }))
vi.mock('./surfaces', () => ({
  ChatRoutesSurface: () => null,
  SidebarSurface: () => null,
  StatusbarSurface: () => null,
  TerminalSurface: () => null
}))
vi.mock('../gateway/hooks/use-gateway-boot', () => ({ useGatewayBoot: () => ({}) }))
vi.mock('../session/hooks/use-context-suggestions', () => ({ useContextSuggestions: () => ({}) }))
vi.mock('../session/hooks/use-cwd-actions', () => ({ useCwdActions: () => ({}) }))
vi.mock('../session/hooks/use-hermes-config', () => ({ useHermesConfig: () => ({}) }))
vi.mock('../session/hooks/use-message-stream', () => ({ useMessageStream: () => ({}) }))
vi.mock('../session/hooks/use-model-controls', () => ({ useModelControls: () => ({}) }))
vi.mock('../session/hooks/use-preview-routing', () => ({ usePreviewRouting: () => ({}) }))
vi.mock('../session/hooks/use-route-resume', () => ({ useRouteResume: () => ({}) }))
vi.mock('../session/hooks/use-session-actions', () => ({
  useSessionActions: () => ({ archiveSession: fixture.archiveSession })
}))
vi.mock('../session/hooks/use-session-list-actions', () => ({ useSessionListActions: () => ({}) }))
vi.mock('../chat/hooks/use-composer-actions', () => ({ useComposerActions: () => ({}) }))
vi.mock('../hooks/use-keybinds', () => ({
  useKeybinds: (actions: KeybindActions) => {
    fixture.actions = actions
  }
}))
vi.mock('../hud/handoff', () => ({ useHudHandoff: () => ({}) }))
vi.mock('../shell/hooks/use-overlay-routing', () => ({ useOverlayRouting: () => ({}) }))
vi.mock('./hooks/use-background-sync', () => ({ useBackgroundSync: () => ({}) }))
vi.mock('./hooks/use-desktop-integrations', () => ({ useDesktopIntegrations: () => ({}) }))
vi.mock('./hooks/use-pet-bridge', () => ({ usePetBridge: () => ({}) }))
vi.mock('./hooks/use-quick-entry-bridge', () => ({ useQuickEntryBridge: () => ({}) }))
vi.mock('./hooks/use-session-tile-delegate', () => ({ useSessionTileDelegate: () => ({}) }))
vi.mock('@/themes/use-skin-command', () => ({ useSkinCommand: () => ({}) }))
vi.mock('../hooks/use-config-record', () => ({ useHermesConfigRecord: () => ({}) }))
vi.mock('./dev/credits-notice-demo', () => ({ installCreditsNoticeDemo: () => undefined }))
vi.mock('@/store/wake-word', async importActual => ({
  ...(await importActual<Record<string, unknown>>()),
  armWakeWord: vi.fn()
}))
vi.mock('./panes', async () => {
  const { atom } = await import('nanostores')

  return { $restartPreviewServer: atom(null), useTitlebarToolContributions: () => [] }
})
vi.mock('../shell/hooks/use-window-controls-overlay-width', () => ({ useWindowControlsOverlayWidth: () => 0 }))

import { ContribWiring } from './wiring'

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

function mount(): KeybindActions {
  render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <ContribWiring>{null}</ContribWiring>
      </QueryClientProvider>
    </MemoryRouter>
  )
  expect(fixture.actions).not.toBeNull()

  return fixture.actions!
}

/** The main tab shows `primary`; a second tab in the same group shows `tile-b`. */
function layout(active: 'session-tile:tile-b' | 'workspace') {
  $layoutTree.set(group(['workspace', 'session-tile:tile-b'], { active, id: 'main' }))
  noteActiveTreeGroup('main')
}

beforeEach(() => {
  vi.clearAllMocks()
  fixture.actions = null
  $pinnedSessionIds.set([])
  $selectedStoredSessionId.set('primary')
  setSessions([makeSessionInfo({ id: 'primary' }), makeSessionInfo({ id: 'tile-b' })])
})

afterEach(() => {
  cleanup()
  queryClient.clear()
  noteActiveTreeGroup(null)
  $layoutTree.set(null)
  $selectedStoredSessionId.set(null)
  $pinnedSessionIds.set([])
  setSessions([])
})

describe('ContribWiring session hotkeys follow the focused session (#160136)', () => {
  it("archives the focused tab's session, not the main tab's", () => {
    layout('session-tile:tile-b')
    mount().archiveSelectedSession()

    expect(fixture.archiveSession).toHaveBeenCalledExactlyOnceWith('tile-b')
  })

  it("pins the focused tab's session, not the main tab's", () => {
    layout('session-tile:tile-b')
    mount().toggleSelectedPin()

    expect($pinnedSessionIds.get()).toEqual(['tile-b'])
  })

  it("still acts on the main tab's session when it is the one focused", () => {
    layout('workspace')
    const actions = mount()
    actions.archiveSelectedSession()
    actions.toggleSelectedPin()

    expect(fixture.archiveSession).toHaveBeenCalledExactlyOnceWith('primary')
    expect($pinnedSessionIds.get()).toEqual(['primary'])
  })
})
