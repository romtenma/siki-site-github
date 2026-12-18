import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import { createTestContext, readManifest, runResolveUrl, runThread, runThreadList } from '@romtenma/siki-site-plugin-sdk/testing'
import plugin from '../src/index'

// The fixtures are small hand-written responses in the shape api.github.com returns.
const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', name), 'utf8')
const { manifest } = readManifest(join(__dirname, '..'))
const domains = manifest?.domains ?? []

const API = 'https://api.github.com/repos/octo/hello.world'
const ISSUES = `${API}/issues?per_page=100`
const ISSUE = `${API}/issues/12`
const COMMENTS = (page: number) => `${API}/issues/12/comments?per_page=100&page=${page}`
const board = { type: 'board', host: 'github.com', board: 'octo.hello.world' } as const
const thread = { type: 'thread', host: 'github.com', board: 'octo.hello.world', threadkey: '12' } as const

const ctx = () => createTestContext({
  routes: {
    [ISSUES]: fixture('issues.json'),
    [ISSUE]: fixture('issue.json'),
    [COMMENTS(1)]: fixture('comments.json'),
  },
})

/** An issue with `count` comments, served 100 to a page. */
function longThread(count: number) {
  const issue = { ...JSON.parse(fixture('issue.json')), comments: count }
  const routes: Record<string, string> = { [ISSUE]: JSON.stringify(issue) }
  for (let page = 1; (page - 1) * 100 <= count; page++) {
    const comments = []
    for (let k = (page - 1) * 100; k < Math.min(count, page * 100); k++) {
      comments.push({ created_at: '2026-12-02T00:00:00Z', body: `comment ${k + 1}`, user: { login: 'u' } })
    }
    routes[COMMENTS(page)] = JSON.stringify(comments)
  }
  return createTestContext({ routes })
}

test('package.json is a valid manifest', () => {
  assert.deepEqual(readManifest(join(__dirname, '..')).errors, [])
  assert.deepEqual(domains, ['github.com'])
})

test('issue URLs resolve without a request; other GitHub pages are not handled', async () => {
  const c = ctx()
  const resolve = async (url: string) => (await runResolveUrl(plugin, url, c, domains)).ref
  assert.deepEqual(await resolve('https://github.com/octo/hello.world/issues'), board)
  assert.deepEqual(await resolve('https://github.com/octo/hello.world/issues?q=is%3Aopen'), board)
  assert.deepEqual(await resolve('https://github.com/octo/hello.world/issues/12'), thread)
  assert.deepEqual(await resolve('https://github.com/octo/hello.world/issues/12#issuecomment-1'), thread)
  assert.equal(await resolve('https://github.com/octo/hello.world'), null)
  assert.equal(await resolve('https://github.com/octo/hello.world/pull/11'), null)
  assert.equal(await resolve('https://github.com/octo/hello.world/issuesx'), null)
  assert.equal(await resolve('https://gist.github.com/octo/hello.world/issues'), null)
  assert.deepEqual(c.requests, [])
})

test('the resolved board and thread pass the checks Siki applies', async () => {
  const c = ctx()
  assert.equal((await runResolveUrl(plugin, 'https://github.com/octo/hello.world/issues/12', c, domains)).error, undefined)
  assert.equal((await runResolveUrl(plugin, 'https://github.com/a-b/.github/issues', c, domains)).error, undefined)
})

test('buildUrl is the reverse of resolveUrl', () => {
  assert.equal(plugin.buildUrl(board), 'https://github.com/octo/hello.world/issues')
  assert.equal(plugin.buildUrl(thread), 'https://github.com/octo/hello.world/issues/12')
  assert.equal(plugin.buildUrl({ ...thread, res: 3 }), 'https://github.com/octo/hello.world/issues/12')
})

test('board info names the repository', async () => {
  assert.deepEqual(await plugin.getBoardInfo!(board, ctx()), { title: 'octo/hello.world' })
})

test('the issue list counts the issue itself as a post', async () => {
  const c = ctx()
  const { rows, text, warnings } = await runThreadList(plugin, board, c)
  assert.deepEqual(warnings, [])
  assert.deepEqual(rows[0], {
    threadkey: '12', title: 'Crash when the <title> is empty', resCount: 3,
    createdAt: Date.parse('2026-12-01T03:00:00Z'), updatedAt: Date.parse('2026-12-10T12:30:00Z'),
  })
  assert.equal(rows[1].resCount, 1)
  assert.equal(text.split('\n').length, 2)
  assert.deepEqual(c.requests.map(r => r.url), [ISSUES])
  assert.equal(c.requests[0].init.headers?.accept, 'application/vnd.github+json')
})

test('a thread is the issue followed by its comments', async () => {
  const c = ctx()
  const { page, text, warnings } = await runThread(plugin, thread, c)
  assert.deepEqual(warnings, [])
  assert.equal(page.title, 'Crash when the <title> is empty')
  assert.deepEqual(page.posts.map(p => [p.num, p.name, p.body]), [
    [1, 'alice', 'Steps to reproduce:<br>1. Open a page<br>2. See the crash'],
    [2, 'carol', 'I can reproduce this.<br>See #12.'],
    [3, 'ghost', ''],
  ])
  assert.equal(page.posts[1].postedAt, Date.parse('2026-12-02T04:05:06Z'))
  assert.equal(text.split('\n').length, 3)
  assert.deepEqual(c.requests.map(r => r.url), [ISSUE, COMMENTS(1)])
})

test('an update without new comments reports no change', async () => {
  const c = ctx()
  await assert.rejects(runThread(plugin, thread, c, { knownCount: 3 }), (e: any) => e.code === 'unchanged')
  assert.deepEqual(c.requests.map(r => r.url), [ISSUE])
})

test('a retry reads the whole thread again', async () => {
  const c = ctx()
  const { page } = await runThread(plugin, thread, c, { knownCount: 3, retry: true })
  assert.equal(page.posts.length, 3)
})

test('a long thread is read page by page, and an update starts at the first new comment', async () => {
  const c = longThread(250)
  const { page } = await runThread(plugin, thread, c)
  assert.equal(page.posts.length, 251)
  assert.deepEqual(page.posts.map(p => p.num), Array.from({ length: 251 }, (_, i) => i + 1))
  assert.equal(page.posts[250].body, 'comment 250')
  assert.deepEqual(c.requests.map(r => r.url), [ISSUE, COMMENTS(1), COMMENTS(2), COMMENTS(3)])

  // 160 posts stored: comments 1..159. Comment 160 is on page 2.
  const u = longThread(250)
  const { page: update } = await runThread(plugin, thread, u, { knownCount: 160 })
  assert.deepEqual(u.requests.map(r => r.url), [ISSUE, COMMENTS(2), COMMENTS(3)])
  assert.deepEqual(update.posts.map(p => p.num).slice(0, 3), [1, 102, 103])
  assert.equal(update.posts.at(-1)!.num, 251)
})

test('a missing issue is reported as not found', async () => {
  const c = createTestContext({ routes: {} })
  await assert.rejects(runThread(plugin, thread, c), (e: any) => e.code === 'not_found')
})

test('the rate limit is reported with the reset time', async () => {
  const c = createTestContext({
    routes: {
      [ISSUES]: { status: 403, text: '{"message":"API rate limit exceeded"}', headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1800000000' } },
    },
  })
  await assert.rejects(runThreadList(plugin, board, c), /rate limit exceeded until/)
})
