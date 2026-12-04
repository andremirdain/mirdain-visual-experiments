// Public runtime API v1. Keep this URL backward compatible across independent app releases.
const DOMAIN = 'mirdainsystems.com'
const ISSUER = 'https://cognito-idp.us-west-1.amazonaws.com/us-west-1_0H3bORnqE'
const ACCESS = 'mirdain_access_token'
const ID = 'mirdain_id_token'
const REFRESH = 'mirdain_refresh_token'
const VERSION = 'mirdain_session_version'
const NAMES = [ACCESS, ID, REFRESH, VERSION]
const FLOW = 'mirdain.oauth.v1'
const sharedHost = () => location.hostname === DOMAIN || location.hostname.endsWith(`.${DOMAIN}`)
const secure = () => location.protocol === 'https:' ? '; Secure' : ''

function claims(token) {
  if (!token) return null
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(part.padEnd(Math.ceil(part.length / 4) * 4, '=')), c => c.charCodeAt(0))))
  } catch { return null }
}

export function getCookie(name) {
  const prefix = `${name}=`
  const values = document.cookie.split(';').map(s => s.trim()).filter(s => s.startsWith(prefix)).map(s => decodeURIComponent(s.slice(prefix.length)))
  // During the one-time host-cookie promotion, prefer the most recently issued JWT.
  if (name === ACCESS || name === ID) values.sort((a, b) => (claims(b)?.iat ?? 0) - (claims(a)?.iat ?? 0))
  return values[0] ?? null
}

function setCookie(name, value, seconds) {
  document.cookie = `${name}=; Path=/; Max-Age=0${secure()}`
  document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${seconds}; SameSite=Lax${secure()}${sharedHost() ? `; Domain=${DOMAIN}` : ''}`
}

function base64(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function createSession(options = {}) {
  const config = {
    domain: 'https://auth.mirdainsystems.com',
    clientId: '60vq9lui8oji9egopaj0v0idl9',
    redirectUri: sharedHost() ? 'https://mirdainsystems.com' : 'http://localhost:3000',
    logoutUri: 'https://mirdainsystems.com/?signed_out=1',
    ...options,
  }
  config.domain = config.domain.replace(/\/$/, '')
  const listeners = new Set()
  let initializing
  let refreshing
  let timer
  let snapshot = ''
  let lastVersion = getCookie(VERSION)

  function valid(token, use, allowExpired = false) {
    const c = claims(token)
    return c?.iss === ISSUER && c.token_use === use &&
      (use === 'access' ? c.client_id : c.aud) === config.clientId &&
      typeof c.exp === 'number' && (allowExpired || c.exp * 1000 > Date.now())
  }

  function read() {
    const access = getCookie(ACCESS)
    const id = getCookie(ID)
    const authenticated = valid(access, 'access') && valid(id, 'id')
    return { isAuthenticated: authenticated, accessToken: authenticated ? access : null,
      email: authenticated ? claims(id).email ?? claims(id)['cognito:username'] ?? null : null }
  }

  function notify() {
    const state = read()
    const next = JSON.stringify(state)
    if (next !== snapshot) {
      snapshot = next
      listeners.forEach(listener => listener(state))
    }
    clearTimeout(timer)
    const exp = claims(getCookie(ACCESS))?.exp
    if (state.isAuthenticated && getCookie(REFRESH)) {
      timer = setTimeout(() => { void getAccessToken().catch(report) }, Math.max(1000, exp * 1000 - Date.now() - 60000))
    }
  }

  function report(error) {
    window.dispatchEvent(new CustomEvent('mirdain-auth-error', { detail: error }))
    console.error('[mirdain] Authentication failed', error)
  }

  function clear() {
    for (const name of NAMES) {
      document.cookie = `${name}=; Path=/; Max-Age=0${secure()}`
      if (sharedHost()) document.cookie = `${name}=; Domain=${DOMAIN}; Path=/; Max-Age=0${secure()}`
    }
    // Never restore the old slicer tab session after another site signs out.
    sessionStorage.removeItem('mirdain.web-slicer.tokens')
    localStorage.removeItem('mirdain:user')
    lastVersion = null
    notify()
  }

  function persist(tokens, newSession = false) {
    if (!valid(tokens.access_token, 'access') || !valid(tokens.id_token, 'id')) throw new Error('Cognito returned tokens for an unexpected user pool or client.')
    const ttl = token => Math.max(0, Math.floor(claims(token).exp - Date.now() / 1000))
    setCookie(ACCESS, tokens.access_token, ttl(tokens.access_token))
    setCookie(ID, tokens.id_token, ttl(tokens.id_token))
    if (tokens.refresh_token) setCookie(REFRESH, tokens.refresh_token, 30 * 24 * 60 * 60)
    if (newSession || !getCookie(VERSION)) setCookie(VERSION, crypto.randomUUID(), 30 * 24 * 60 * 60)
    lastVersion = getCookie(VERSION)
    notify()
  }

  async function exchange(params) {
    const response = await fetch(`${config.domain}/oauth2/token`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: config.clientId, ...params }),
    })
    if (!response.ok) throw new Error(`Cognito token exchange failed (${response.status}). Please sign in again.`)
    return response.json()
  }

  async function getAccessToken() {
    const access = getCookie(ACCESS)
    if (read().isAuthenticated && claims(access).exp * 1000 > Date.now() + 60000) return access
    const refresh = getCookie(REFRESH)
    if (!refresh) { notify(); return read().accessToken }
    refreshing ??= (async () => {
      const version = getCookie(VERSION)
      const tokens = await exchange({ grant_type: 'refresh_token', refresh_token: refresh })
      // A sign-out or account switch in another tab wins over an in-flight refresh.
      if (getCookie(VERSION) !== version || getCookie(REFRESH) !== refresh) return null
      persist({ ...tokens, refresh_token: tokens.refresh_token ?? refresh })
      return tokens.access_token
    })().catch(error => {
      if (getCookie(REFRESH) === refresh) clear()
      throw error
    }).finally(() => { refreshing = undefined })
    return refreshing
  }

  async function signIn() {
    const verifier = base64(crypto.getRandomValues(new Uint8Array(32)))
    const challenge = base64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
    const state = base64(crypto.getRandomValues(new Uint8Array(16)))
    sessionStorage.setItem(FLOW, JSON.stringify({ verifier, state, returnPath: location.pathname + location.search + location.hash }))
    const params = new URLSearchParams({ client_id: config.clientId, redirect_uri: config.redirectUri,
      response_type: 'code', scope: 'email openid', code_challenge: challenge, code_challenge_method: 'S256', state })
    location.assign(`${config.domain}/oauth2/authorize?${params}`)
  }

  function signOut() {
    clear()
    sessionStorage.removeItem(FLOW)
    const params = new URLSearchParams({ client_id: config.clientId, logout_uri: config.logoutUri })
    location.assign(`${config.domain}/logout?${params}`)
  }

  function init() {
    initializing ??= (async () => {
      const params = new URLSearchParams(location.search)
      if (params.get('mirdain_logout') === '1') { signOut(); return }
      if (params.get('signed_out') === '1') {
        clear()
        params.delete('signed_out')
        history.replaceState({}, '', location.pathname + (params.size ? `?${params}` : '') + location.hash)
        return
      }
      if (params.has('error') || params.has('code')) {
        const flow = JSON.parse(sessionStorage.getItem(FLOW) ?? 'null')
        sessionStorage.removeItem(FLOW)
        const url = new URL(location.href)
        for (const name of ['code', 'state', 'error', 'error_description']) url.searchParams.delete(name)
        history.replaceState({}, '', url.pathname + url.search + url.hash)
        if (params.has('error')) throw new Error(params.get('error_description') || params.get('error'))
        if (!flow?.verifier || !flow.state || params.get('state') !== flow.state) throw new Error('Invalid sign-in state. Please sign in again.')
        const tokens = await exchange({ grant_type: 'authorization_code', code: params.get('code'), code_verifier: flow.verifier, redirect_uri: config.redirectUri })
        persist(tokens, true)
        if (flow.returnPath.startsWith('/') && !flow.returnPath.startsWith('//')) {
          // Shared beta links may need a fresh route render after the callback.
          if (new URL(flow.returnPath, location.origin).pathname !== location.pathname) location.replace(flow.returnPath)
          else history.replaceState({}, '', flow.returnPath)
        }
      } else if (read().isAuthenticated) {
        // Promote sessions created by the old host-only main site and beta builds.
        persist({ access_token: getCookie(ACCESS), id_token: getCookie(ID), refresh_token: getCookie(REFRESH) })
      }
      await getAccessToken()
      notify()
    })().catch(error => { initializing = undefined; throw error })
    return initializing
  }

  async function sync() {
    // Host-only cookies left by an older release must not resurrect a signed-out session.
    if (lastVersion && !getCookie(VERSION)) clear()
    lastVersion = getCookie(VERSION)
    try { await getAccessToken() } catch (error) { report(error) }
    notify()
  }
  window.addEventListener('focus', () => { void sync() })
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void sync() })
  setInterval(() => { if (!document.hidden) void sync() }, 3000)
  return { init, read, getAccessToken, signIn, signOut, clear,
    subscribe(listener) { listeners.add(listener); listener(read()); return () => listeners.delete(listener) } }
}

// The same disclosure and styling run in each app, without a React dependency.
export function mountAccountMenu(container, session, { beforeSignOut, onError, theme = 'dark' } = {}) {
  const host = document.createElement('div')
  host.style.cssText = 'position:relative;min-width:0;max-width:100%'
  const root = host.attachShadow({ mode: 'open' })
  root.innerHTML = `<style>
    :host{display:block;font:inherit;color:${theme === 'light' ? '#182b32' : '#e7eef4'}}
    *{box-sizing:border-box} [hidden]{display:none!important}
    .account{position:relative;font-size:var(--account-font-size,13px);line-height:1.4}
    button,a{font:inherit;color:inherit;cursor:pointer}button{border:1px solid ${theme === 'light' ? '#b8c4c6' : '#3b4e57'};border-radius:4px;background:transparent;padding:9px 12px}
    .trigger{display:block;max-width:min(30vw,280px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .panel{position:absolute;right:0;top:100%;padding-top:8px;min-width:205px;z-index:100}
    nav{border:1px solid ${theme === 'light' ? '#c9d0cf' : '#3b4e57'};background:${theme === 'light' ? '#fff' : '#0a0e11'};box-shadow:0 8px 28px #0003;border-radius:4px;padding:6px}
    a,.signout{display:block;text-align:left;width:100%;padding:10px 12px;text-decoration:none;border:0;border-radius:2px}
    a:hover,.signout:hover{background:${theme === 'light' ? '#edf1ef' : '#172429'}}
    .signout{border-top:1px solid ${theme === 'light' ? '#dce1df' : '#29383f'};margin-top:4px}
    :focus-visible{outline:2px solid #b34e98;outline-offset:2px}
    .account-heading{display:flex;align-items:center;gap:8px}
    .error{display:grid;place-items:center;flex:none;width:20px;height:20px;padding:0;border:0;background:transparent;color:#f28a78;font-size:16px;line-height:1}
    .error:hover{background:transparent}
    @media(max-width:600px){.trigger{max-width:42vw}}
  </style><div class="account"><div class="account-heading"><button class="trigger" part="trigger" type="button">Sign in</button>
    <button class="error" type="button" title="Authentication failed. Try again." aria-label="Authentication failed. Try again." hidden><svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="8" stroke="currentColor" stroke-width="1.5"/><path d="M10 5.5v5M10 14v.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button></div>
    <div id="account-links" class="panel" hidden><nav aria-label="Account">
      <a href="https://beta.mirdainsystems.com/">Workspace</a>
      <a href="https://slicer.mirdainsystems.com/">Slicer</a>
      <button class="signout" type="button">Sign out</button>
    </nav></div></div>`
  container.appendChild(host)
  const account = root.querySelector('.account')
  const trigger = root.querySelector('.trigger')
  const panel = root.querySelector('.panel')
  const errorBox = root.querySelector('.error')
  let signedIn = false
  let busy = false
  const open = value => { panel.hidden = !value; trigger.setAttribute('aria-expanded', String(value)) }
  function fail(error) {
    if (onError) onError(error)
    else { errorBox.hidden = false }
  }
  const unsubscribe = session.subscribe(state => {
    signedIn = state.isAuthenticated
    if (signedIn) errorBox.hidden = true
    trigger.textContent = signedIn ? state.email ?? 'Account' : 'Sign in'
    trigger.title = signedIn ? state.email ?? 'Account' : 'Sign in'
    if (signedIn) { trigger.setAttribute('aria-controls', 'account-links'); trigger.setAttribute('aria-expanded', String(!panel.hidden)) }
    else { open(false); trigger.removeAttribute('aria-controls'); trigger.removeAttribute('aria-expanded') }
  })
  trigger.addEventListener('click', () => {
    errorBox.hidden = true
    if (signedIn) open(panel.hidden)
    else void session.signIn().catch(fail)
  })
  errorBox.addEventListener('click', () => {
    errorBox.hidden = true
    void session.init().then(() => { if (!session.read().isAuthenticated) return session.signIn() }).catch(fail)
  })
  account.addEventListener('pointerenter', event => { if (signedIn && event.pointerType === 'mouse') open(true) })
  account.addEventListener('pointerleave', () => { if (!root.activeElement) open(false) })
  account.addEventListener('focusout', event => { if (!account.contains(event.relatedTarget)) open(false) })
  account.addEventListener('keydown', event => {
    if (event.key === 'Escape') { open(false); trigger.focus() }
    if (event.key === 'ArrowDown' && event.target === trigger && signedIn) {
      event.preventDefault(); open(true); panel.querySelector('a').focus()
    }
  })
  const outside = event => { if (!event.composedPath().includes(host)) open(false) }
  document.addEventListener('pointerdown', outside)
  root.querySelector('.signout').addEventListener('click', async () => {
    if (busy) return
    busy = true
    try {
      if (beforeSignOut) await beforeSignOut()
      session.signOut()
    } catch (error) { fail(error) }
    finally { busy = false }
  })
  return () => { unsubscribe(); document.removeEventListener('pointerdown', outside); host.remove() }
}
