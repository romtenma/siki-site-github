// Siki site plugin for GitHub Issues (github.com).
//
// Issues are read from the public REST API (api.github.com) without a token, so GitHub's
// limit for unauthenticated requests applies (60 an hour per IP address).
//
//   https://github.com/<owner>/<repo>/issues          → board "<owner>.<repo>"
//   https://github.com/<owner>/<repo>/issues/<number> → thread <number>
//
// Post 1 is the issue itself and post n + 1 is its n-th comment. The issue list holds the
// latest 100 open issues and pull requests, as the API returns them.

// Only types come from the SDK, so the bundle holds this file's code alone.
import type { BoardInfo, BoardRef, Post, SiteContext, SitePlugin, SiteRef, ThreadPage, ThreadRef, ThreadRow } from '@romtenma/siki-site-plugin-sdk'

const HOST = 'github.com'
const API = 'https://api.github.com'
const PER_PAGE = 100
// 50 pages of 100 comments; a thread that long is cut there.
const MAX_COMMENT_PAGES = 50

// GitHub owner names have no dots, so the first dot of a board key separates owner and repo.
const ISSUES_PATH = /^\/([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9_.-]{1,100})\/issues(?:\/(\d+))?(?:\/|$)/

type User = { login: string } | null
type Issue = { number: number, title: string, comments: number, created_at: string, updated_at: string, body: string | null, user: User }
type Comment = { created_at: string, body: string | null, user: User }

export function splitBoard(board: string): { owner: string, repo: string } {
  const dot = board.indexOf('.')
  return { owner: board.slice(0, dot), repo: board.slice(dot + 1) }
}

function repoPath(board: string): string {
  const { owner, repo } = splitBoard(board)
  return `${owner}/${repo}`
}

async function api<T>(ctx: SiteContext, path: string): Promise<T> {
  const url = `${API}${path}`
  const res = await ctx.fetch(url, { headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' } })
  if (res.status === 200) return JSON.parse(res.text) as T
  if (res.status === 404 || res.status === 410) throw ctx.errors.notFound(`${url} was not found`)
  if ((res.status === 403 || res.status === 429) && res.headers['x-ratelimit-remaining'] === '0') {
    const reset = Number(res.headers['x-ratelimit-reset'])
    const at = reset ? ` until ${new Date(reset * 1000).toLocaleTimeString()}` : ''
    throw new Error(`GitHub API rate limit exceeded${at}`)
  }
  let message = ''
  try { message = JSON.parse(res.text).message ?? '' } catch { }
  throw new Error(`HTTP ${res.status} for ${url}${message ? `: ${message}` : ''}`)
}

function toPost(num: number, item: Issue | Comment): Post {
  return {
    num,
    name: item.user?.login ?? 'ghost',
    postedAt: Date.parse(item.created_at),
    body: (item.body ?? '').replace(/\r?\n/g, '<br>'),
  }
}

export function toThreadRows(issues: Issue[]): ThreadRow[] {
  return issues.map(issue => ({
    threadkey: String(issue.number),
    title: issue.title,
    resCount: issue.comments + 1,
    createdAt: Date.parse(issue.created_at),
    updatedAt: Date.parse(issue.updated_at),
  }))
}

const plugin: SitePlugin = {
  resolveUrl(url: URL): SiteRef | null {
    if (url.hostname !== HOST) return null
    const m = url.pathname.match(ISSUES_PATH)
    if (!m) return null
    const board = `${m[1]}.${m[2]}`
    return m[3]
      ? { type: 'thread', host: HOST, board, threadkey: m[3] }
      : { type: 'board', host: HOST, board }
  },

  buildUrl(ref: SiteRef): string {
    const base = `https://${HOST}/${repoPath(ref.board)}/issues`
    return ref.type === 'thread' ? `${base}/${ref.threadkey}` : base
  },

  async getBoardInfo(ref: BoardRef): Promise<BoardInfo> {
    return { title: repoPath(ref.board) }
  },

  async getThreadList(ref: BoardRef, ctx: SiteContext): Promise<ThreadRow[]> {
    return toThreadRows(await api<Issue[]>(ctx, `/repos/${repoPath(ref.board)}/issues?per_page=${PER_PAGE}`))
  },

  async getThread(ref: ThreadRef, opts, ctx: SiteContext): Promise<ThreadPage> {
    const base = `/repos/${repoPath(ref.board)}/issues/${ref.threadkey}`
    const issue = await api<Issue>(ctx, base)
    const total = issue.comments + 1
    const fromStart = opts.retry || opts.knownCount < 1
    if (!fromStart && opts.knownCount >= total) throw ctx.errors.unchanged()

    // Comment k (0-based) is post k + 2. An update starts at the page holding the first comment not yet stored.
    const firstPage = fromStart ? 1 : Math.floor((opts.knownCount - 1) / PER_PAGE) + 1
    const posts: Post[] = [toPost(1, issue)]
    for (let page = firstPage; page <= MAX_COMMENT_PAGES; page++) {
      const comments = await api<Comment[]>(ctx, `${base}/comments?per_page=${PER_PAGE}&page=${page}`)
      comments.forEach((c, i) => posts.push(toPost((page - 1) * PER_PAGE + i + 2, c)))
      if (comments.length < PER_PAGE) break
    }
    return { title: issue.title, posts }
  },
}

export default plugin
