import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findMentions } from '../src/api/mentions.ts'

test('members, usernames and agent names use the same mention boundaries', () => {
  const members = [
    { user_id: 'short', name: '小明', username: 'ming' },
    { user_id: 'long', name: '小明明', username: 'long' },
    { user_id: 'disabled', name: '停用', disabled: true },
  ]
  const agents = [
    { agent_id: 'collision', name: '小明' },
    { agent_id: 'one', name: '审核员' },
    { agent_id: 'two', name: '开发者' },
  ]
  const text = '@小明明白 @小明明】 @ming/ @停用 @小明； @开发者 @审核员'
  assert.deepEqual(findMentions(text, members, agents).map(({ token, id, kind }) => [token, id, kind]), [
    ['小明明', 'long', 'member'],
    ['ming', 'short', 'member'],
    ['小明', 'short', 'member'],
    ['开发者', 'two', 'agent'],
    ['审核员', 'one', 'agent'],
  ])
})
