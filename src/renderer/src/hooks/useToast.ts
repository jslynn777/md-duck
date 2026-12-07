import { useCallback, useEffect, useRef, useState } from 'react'

export function useToast(duration = 1800) {
  const [toast, setToast] = useState('')
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const generation = useRef(0)
  const show = useCallback((message: string) => {
    const current = ++generation.current
    if (timer.current !== undefined) clearTimeout(timer.current)
    setToast(message)
    timer.current = setTimeout(() => { if (generation.current === current) setToast('') }, duration)
  }, [duration])
  useEffect(() => () => { generation.current++; if (timer.current !== undefined) clearTimeout(timer.current) }, [])
  return { toast, show }
}
