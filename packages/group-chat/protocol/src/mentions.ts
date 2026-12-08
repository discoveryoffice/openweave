/**
 * `@Name` resolution shared by the group host and the Web client. One rule
 * decides both who answers and what the message renders as a mention, so the
 * displayed recipients match the addressed recipients.
 * @module @deepseek-ai/dsh-group-chat-protocol/mentions
 */

import type { BotId } from './brand.ts'
import type { MentionSpan } from './types.ts'

/** Words that address every room member. */
export const ALL_WORDS: readonly string[] = Object.freeze([
  'all', 'everyone', '所有人', '全体',
])

/** Names that stand for the user in a chat log and cannot name a Bot. */
export const USER_NAMES: readonly string[] = Object.freeze(['user', 'you'])

const NAME_GOES_ON = /^(?:[a-z0-9_\-/\\]|\.[a-z0-9_-])/i
const ADDRESS_BEFORE = /[a-z0-9_./]/i
const LITERAL = /```[\s\S]*?(?:```|$)|`[^`\n]*`|\[[^\]\n]*\]\([^)\s]*(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\)/g

interface Candidate {
  readonly name: string
  readonly id: BotId
}

export interface MentionMatch extends MentionSpan {
  readonly all: boolean
  readonly botId?: BotId
  readonly token: string
}

/**
 * Validate a Bot name for unambiguous `@` addressing.
 * @param name - candidate Bot name.
 * @returns a readable problem, or undefined when the name is valid.
 */
export function nameProblem(name: string): string | undefined {
  const text = String(name ?? '').trim()
  if (text === '') return 'A Bot needs a name'
  if (/[@`\r\n]/.test(text)) return 'A Bot name cannot contain @, ` or a line break'
  if (ALL_WORDS.includes(text.toLowerCase())) {
    return `"${text}" calls everyone in a group, so it cannot be a Bot name`
  }
  if (USER_NAMES.includes(text.toLowerCase())) {
    return `"${text}" stands for the user in a chat, so it cannot be a Bot name`
  }
  return undefined
}

/**
 * Find DSH conversation references (`@label`) that must not call a Bot.
 * @param text - source message text.
 * @param labels - referenced conversation labels.
 * @returns non-overlapping reference spans in text order.
 */
export function referenceSpans(text: string, labels: readonly string[] = []): readonly MentionSpan[] {
  const spans: MentionSpan[] = []
  for (const label of [...labels].sort((a, b) => b.length - a.length)) {
    if (label === '') continue
    const mention = `@${label}`
    for (let at = text.indexOf(mention); at !== -1; at = text.indexOf(mention, at + 1)) {
      const end = at + mention.length
      if ((at > 0 && ADDRESS_BEFORE.test(text[at - 1] ?? '')) || NAME_GOES_ON.test(text.slice(end))) continue
      if (spans.some(span => at < span.end && span.start < end)) continue
      spans.push({ start: at, end })
      break
    }
  }
  return spans.sort((a, b) => a.start - b.start)
}

function fitsAt(text: string, at: number, word: string): boolean {
  return text.slice(at, at + word.length).toLowerCase() === word.toLowerCase()
    && !NAME_GOES_ON.test(text.slice(at + word.length))
}

function overlaps(spans: readonly MentionSpan[], start: number, end: number): boolean {
  return spans.some(span => start < span.end && span.start < end)
}

/**
 * Resolve every `@Name` and `@all` outside code, links, and references.
 * @param text - source message text.
 * @param bots - candidate Bots with names and stable identifiers.
 * @param options - referenced conversation labels to exclude.
 * @returns mention matches in text order; longest names match first.
 */
export function mentionSpans(
  text: string,
  bots: readonly { readonly name: string; readonly id: BotId }[],
  options: { readonly references?: readonly string[] } = {},
): readonly MentionMatch[] {
  const value = String(text ?? '')
  const skip: MentionSpan[] = [
    ...[...value.matchAll(LITERAL)].map(match => ({
      start: match.index,
      end: match.index + match[0].length,
    })),
    ...referenceSpans(value, options.references ?? []),
  ]
  const candidates: readonly Candidate[] = bots
    .filter(bot => bot?.name)
    .map(bot => ({ name: bot.name, id: bot.id }))
    .sort((a, b) => b.name.length - a.name.length)

  const spans: MentionMatch[] = []
  for (let at = value.indexOf('@'); at !== -1; at = value.indexOf('@', at + 1)) {
    if ((at > 0 && ADDRESS_BEFORE.test(value[at - 1] ?? '')) || overlaps(skip, at, at + 1)) continue
    const bot = candidates.find(candidate => fitsAt(value, at + 1, candidate.name))
    const all = bot === undefined
      ? ALL_WORDS.find(word => fitsAt(value, at + 1, word))
      : undefined
    if (bot === undefined && all === undefined) continue
    const end = at + 1 + (bot === undefined ? (all ?? '').length : bot.name.length)
    spans.push(bot === undefined
      ? { start: at, end, all: true, token: value.slice(at, end) }
      : { start: at, end, all: false, botId: bot.id, token: value.slice(at, end) })
    at = end - 1
  }
  return spans
}

/**
 * Collect Bot mention identifiers from resolved spans.
 * @param text - source message text.
 * @param bots - candidate Bots.
 * @param options - referenced conversation labels to exclude.
 * @returns Bot identifiers named by real mentions.
 */
export function captureMentionRefs(
  text: string,
  bots: readonly { readonly name: string; readonly id: BotId }[],
  options: { readonly references?: readonly string[] } = {},
): readonly BotId[] {
  return mentionSpans(text, bots, options)
    .filter(match => !match.all && match.botId !== undefined)
    .map(match => match.botId)
    .filter((id): id is BotId => id !== undefined)
}

/**
 * Rebase mention spans onto a slice of the original text.
 * @param refs - spans in the original text.
 * @param start - slice start offset.
 * @param end - slice end offset.
 * @returns spans shifted into slice coordinates.
 */
export function sliceMentionRefs(
  refs: readonly MentionSpan[],
  start: number,
  end: number,
): readonly MentionSpan[] {
  return refs.flatMap(ref => ref.start >= start && ref.end <= end
    ? [{ start: ref.start - start, end: ref.end - start }]
    : [])
}
