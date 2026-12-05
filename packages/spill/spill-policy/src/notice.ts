/** Browser-safe formatting and recognition of persisted spill-policy notices. */
import { describeOmitted, type Omitted } from '@deepseek-ai/dsh-output-retention'
import type { SpillRef } from '@deepseek-ai/dsh-spill'
import type {} from '@deepseek-ai/dsh-session-projection/types'

/** Structured anchor recovered from a persisted spill notice, without the preview text. */
export interface SpillAnchor {
  /** Opaque recovery locator saved with the full result. */
  readonly locator: string
  /** Guidance for retrieving the full result. */
  readonly retrievalHint: string
  /** Exact byte count omitted from the inline preview. */
  readonly omittedBytes: number
  /** Whole images omitted from the inline preview. */
  readonly omittedImages: number
}

/** Read-only anchor per settled tool call, derived from persisted result notices. */
export interface SpillAnchorView {
  /** Tool call id to its recovery anchor. */
  readonly byCall: Readonly<Record<string, SpillAnchor>>
}

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    /** Recovery anchors for results whose inline preview was truncated. */
    spills: SpillAnchorView
  }
}

const OPEN = '('
const CLOSE = ')'
const LOCATION = ' Full formatted result stored at: '
const GUIDANCE_SEPARATOR = '. '
const SEPARATOR = '\n\n'
const EXACT_OMISSION = describeOmitted({ kind: 'exact', count: 0 }, 'bytes')
const COUNT_OFFSET = EXACT_OMISSION.indexOf('0')
const COUNT_SUFFIX = EXACT_OMISSION.slice(COUNT_OFFSET + 1)

/**
 * Format the notice appended to a retained preview, preserving its persisted spelling.
 * @param omitted - bytes omitted by the retention policy.
 * @param ref - saved text locator and retrieval guidance.
 * @param images - number of whole images omitted alongside text.
 * @returns the complete notice without a leading preview separator.
 */
export function formatSpillNotice(omitted: Omitted, ref: Pick<SpillRef, 'locator' | 'retrievalHint'>, images = 0): string {
  const imageNotice = images > 0 ? ` Omitted ${images} images.` : ''
  return `${OPEN}${describeOmitted(omitted, 'bytes')}${imageNotice}${LOCATION}${ref.locator}${GUIDANCE_SEPARATOR}${ref.retrievalHint}${CLOSE}`
}

function isOmission(text: string): boolean {
  const imageNotice = / Omitted ([1-9][0-9]*) images\.$/.exec(text)
  if (imageNotice !== null) {
    if (!Number.isSafeInteger(Number(imageNotice[1]))) return false
    text = text.slice(0, imageNotice.index)
  }
  if (text === describeOmitted({ kind: 'none' }, 'bytes')
    || text === describeOmitted({ kind: 'unknown' }, 'bytes')) return true
  const count = Number(text.slice(COUNT_OFFSET, text.length - COUNT_SUFFIX.length))
  return Number.isSafeInteger(count) && count >= 0
    && text === describeOmitted({ kind: 'exact', count }, 'bytes')
}

/**
 * Recognize a final spill-policy notice in persisted text, including notice-only output.
 * This identifies the text convention, not authenticated tool-output origin.
 * @param text - complete recorded text result.
 * @returns whether a complete notice occupies the end of the result.
 */
export function hasSpillNotice(text: string): boolean {
  if (!text.endsWith(CLOSE)) return false
  let start = 0
  while (true) {
    const next = text.indexOf(`${SEPARATOR}${OPEN}`, start)
    const candidate = text.slice(start, next < 0 ? -CLOSE.length : next)
    const location = candidate.indexOf(LOCATION, OPEN.length)
    if (candidate.startsWith(OPEN) && location >= 0
      && isOmission(candidate.slice(OPEN.length, location))) {
      return text.indexOf(GUIDANCE_SEPARATOR, start + location + LOCATION.length) >= 0
    }
    if (next < 0) return false
    start = next + SEPARATOR.length
  }
}

/**
 * Read the recovery anchor out of one persisted text result.
 * The notice is the durable record of a spill, so the projection needs no
 * extra session event: the same text that renders the preview identifies the
 * full result on both live and replay paths.
 * @param text - complete recorded text result.
 * @returns the anchor, or undefined when the text carries no complete notice.
 */
export function parseSpillNotice(text: string): SpillAnchor | undefined {
  if (!hasSpillNotice(text)) return undefined
  const separator = text.lastIndexOf(`${SEPARATOR}${OPEN}`)
  const from = separator < 0 ? 0 : separator + SEPARATOR.length
  const candidate = text.slice(from, text.length - CLOSE.length)
  const location = candidate.indexOf(LOCATION, OPEN.length)
  if (location < 0) return undefined
  const omission = candidate.slice(OPEN.length, location)
  const imageNotice = / Omitted ([1-9][0-9]*) images\.$/.exec(omission)
  const bytesText = imageNotice === null ? omission : omission.slice(0, imageNotice.index)
  const omittedBytes = Number(bytesText.slice(COUNT_OFFSET, bytesText.length - COUNT_SUFFIX.length))
  if (!Number.isSafeInteger(omittedBytes)) return undefined
  const remainder = candidate.slice(location + LOCATION.length)
  const guidance = remainder.indexOf(GUIDANCE_SEPARATOR)
  if (guidance < 0) return undefined
  return {
    locator: remainder.slice(0, guidance),
    retrievalHint: remainder.slice(guidance + GUIDANCE_SEPARATOR.length),
    omittedBytes,
    omittedImages: imageNotice === null ? 0 : Number(imageNotice[1]),
  }
}
