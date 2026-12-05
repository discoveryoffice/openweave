import { memo, useMemo } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import { IconCodeOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
// Merges the `ptcDispatches` key into SessionProjectionMap for useProjection.
import type {} from '@deepseek-ai/dsh-tool-executor-ptc/client'
import type { PtcDispatchCallView } from '@deepseek-ai/dsh-tool-executor-ptc/client'
import type { ToolCallViewProps } from '../../contract/slots.ts'
import { ToolRow } from '../components/ToolRow.tsx'
import type { ToolDetailsModel } from '../components/ToolDetails.tsx'
import { toolRowModel } from '../models/tool-call-model.ts'
import { CONVERSATION_NS as NS } from '../../locale.ts'

type RunCodeRowProps = ToolCallViewProps & PropsLocale<'conversation'>

const CODE_ICON = <IconCodeOutlineRegular size={14} />

/**
 * Read-only detail rows for the sub-calls a `run_code` program dispatched.
 * @param calls - sub-calls of this outer call, in start order.
 * @param t - conversation translator.
 * @returns a compact detail model, or undefined when no sub-call was logged.
 */
function dispatchDetails(calls: readonly PtcDispatchCallView[], t: RunCodeRowProps['t']): ToolDetailsModel | undefined {
  if (calls.length === 0) return undefined
  return {
    compact: true,
    items: calls.map(call => ({
      title: call.name,
      ...(call.arguments === '' ? {} : { subtitle: call.arguments }),
      ...(call.state === 'error'
        ? { badge: { label: t('row.failed'), tone: 'error' as const } }
        : {
          status: {
            value: call.state === 'ok' ? 'completed' as const : 'in_progress' as const,
            label: call.state === 'ok' ? t('todo.status.completed') : t('row.running'),
          },
        }),
      fields: [],
      ...(call.error?.reason === undefined ? {} : { description: call.error.reason }),
      ...(call.output === '' ? {} : { lines: call.output.split('\n') }),
    })),
  }
}

/**
 * Render a `run_code` call together with the sub-calls it dispatched inside the
 * program. The projection reads the log-only dispatch events, so the sub calls
 * never re-enter model context and replay renders the same rows.
 * @param props - tool call, session projection reader, locale, and inspection callback.
 * @returns the program row with its nested dispatch details.
 */
export const RunCodeRow = memo(function RunCodeRow({
  callId, toolName, block, useProjection, useDisclosure, t, inspect,
}: RunCodeRowProps) {
  const model = useMemo(() => toolRowModel(toolName, block), [toolName, block])
  const calls = useProjection('ptcDispatches', view => view?.byRoot[callId])
  const details = useMemo(() => calls === undefined ? undefined : dispatchDetails(calls, t), [calls, t])
  return (
    <ToolRow
      useDisclosure={useDisclosure}
      t={t}
      variant="code"
      toolName={toolName}
      icon={CODE_ICON}
      title={t('tool.title.code')}
      summary={model.summary}
      bodyRaw={model.bodyRaw}
      output={model.output}
      errorSummary={model.errorSummary}
      details={details}
      state={model.state}
      inspect={inspect}
    />
  )
})

/** Registers the keyed `run_code` view that renders the PTC dispatch projection. */
export const runCodeToolview = {
  name: 'ptc-dispatch-toolview',
  inject: ['slots'],
  apply(ctx: Context): void {
    ctx.slots.inject('tool.call.toolview', () =>
      ctx.slots.register({ name: 'tool.call.toolview', key: 'run_code', locale: NS }, RunCodeRow))
  },
}
