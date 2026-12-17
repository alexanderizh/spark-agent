import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from 'react'
import type { SessionId } from '@spark/protocol'
import { useToast } from '../../components/Toast'
import { translate } from '../../i18n'
import { createSubmitGate } from './submit-gate'
import {
  clearSteeredDraftText,
  type ComposerDraftMap,
  type ComposerDraftWriter,
} from './composer-drafts'

// 请求生命周期跨越 Composer 卸载。只保留进行中的会话，通知所有已挂载的草稿副本。
const pendingSessions = new Set<string>()
const subscribers = new Set<(bucket: string, acceptedText?: string) => void>()

function readQueuePreference(): boolean {
  try {
    return (
      JSON.parse(window.localStorage.getItem('spark-settings-general') ?? '{}')
        ?.followUpBehavior === 'queue'
    )
  } catch {
    return false
  }
}

export function useTurnSteering(
  bucket: string,
  sessionId: SessionId | null,
  value: string,
  setDrafts: Dispatch<SetStateAction<ComposerDraftMap>>,
  writer: RefObject<ComposerDraftWriter | null>,
) {
  const { toast } = useToast()
  const [queueByDefault, setQueueByDefault] = useState(readQueuePreference)
  useEffect(() => {
    const refresh = () => setQueueByDefault(readQueuePreference())
    window.addEventListener('spark-settings-updated', refresh)
    window.addEventListener('storage', refresh)
    return () => {
      window.removeEventListener('spark-settings-updated', refresh)
      window.removeEventListener('storage', refresh)
    }
  }, [])
  const [target, setTarget] = useState<{ sessionId: SessionId; turnId: string } | null>(null)
  const [pending, setPending] = useState(() => new Set(pendingSessions))
  const gate = useMemo(() => {
    const submit = createSubmitGate()
    return {
      tryEnter: () => !pendingSessions.has(bucket) && submit.tryEnter(),
      leave: submit.leave,
    }
  }, [bucket])

  useLayoutEffect(() => {
    const onChange = (id: string, acceptedText?: string) => {
      setPending(new Set(pendingSessions))
      if (acceptedText == null) return
      // 先落盘，避免防抖写入在成功清理后重新写回旧文本。
      writer.current?.flush()
      setDrafts((current) => {
        const draft = current[id]
        if (draft?.value !== acceptedText) return current
        return { ...current, [id]: { ...draft, value: '' } }
      })
    }
    subscribers.add(onChange)
    return () => {
      subscribers.delete(onChange)
    }
  }, [setDrafts, writer])

  // turn/start 可能晚于 working，连续排队的轮次之间也可能没有 idle。
  useEffect(() => {
    setTarget(null)
    if (!sessionId) return
    let disposed = false
    let timer: ReturnType<typeof setTimeout>
    async function refresh(id: SessionId) {
      let turnId = null
      try {
        turnId = (await window.spark.invoke('session:steer-target', { sessionId: id })).turnId
      } catch {
        // 能力查询失败时仍允许普通排队。
      }
      if (disposed) return
      setTarget((prev) =>
        turnId ? (prev?.turnId === turnId ? prev : { sessionId: id, turnId }) : null,
      )
      timer = setTimeout(() => void refresh(id), 1500)
    }
    void refresh(sessionId)
    return () => {
      disposed = true
      clearTimeout(timer)
    }
  }, [sessionId])

  const available =
    target != null &&
    target.sessionId === sessionId &&
    value.trim().length > 0 &&
    !value.trimStart().startsWith('/')
  const send = async () => {
    if (
      !available ||
      !target ||
      target.sessionId !== sessionId ||
      target.sessionId !== bucket ||
      !gate.tryEnter()
    ) {
      return
    }
    pendingSessions.add(bucket)
    for (const notify of subscribers) notify(bucket)
    let accepted = false
    try {
      const result = await window.spark.invoke('session:steer', { ...target, text: value.trim() })
      if (!result.accepted) {
        setTarget((current) => (current === target ? null : current))
        toast.error(translate('composerV2.steerFailed'))
        return
      }
      accepted = true
      toast.success(translate('composerV2.steerAccepted'))
    } catch {
      toast.error(translate('composerV2.steerFailed'))
    } finally {
      gate.leave()
      pendingSessions.delete(bucket)
      for (const notify of subscribers) notify(bucket, accepted ? value : undefined)
      if (accepted) clearSteeredDraftText(bucket, value)
    }
  }
  return {
    available,
    shouldSteer: (alternate = false) => available && queueByDefault === alternate,
    pending: pending.has(bucket),
    gate,
    send,
  }
}
