import { nextTick, onMounted, onUnmounted, ref } from 'vue'

// Async markdown, tab changes and composer resizing can all change the tail without producing a token.
export function useTranscript(canFollow: () => boolean) {
  const transcript = ref<HTMLElement>()
  const column = ref<HTMLElement>()
  const followTail = ref(true)
  // Last tail position written by auto-follow. A reader's upward scroll can land before its scroll event,
  // so auto-follow compares against this instead of trusting a possibly stale followTail.
  let autoScrollTop = -1
  function distanceFromTail(element: HTMLElement): number {
    return element.scrollHeight - element.scrollTop - element.clientHeight
  }
  function updateFollow(): void {
    const element = transcript.value
    if (!element) return
    // A scroll event from our last write can arrive after another tool card has loaded.
    // Ignore the extra space below the viewport while the scroll position is unchanged.
    if (followTail.value && Math.abs(element.scrollTop - autoScrollTop) < 1) return
    followTail.value = distanceFromTail(element) < 40
    if (followTail.value) autoScrollTop = element.scrollTop
  }
  function jumpToLatest(): void {
    followTail.value = true
    const element = transcript.value
    if (!element) return
    element.scrollTop = element.scrollHeight
    autoScrollTop = element.scrollTop
  }
  async function followLatest(): Promise<void> {
    if (!canFollow() || !followTail.value) return
    await nextTick()
    const element = transcript.value
    if (!element || !canFollow() || !followTail.value) return
    if (element.scrollTop < autoScrollTop - 1 && distanceFromTail(element) >= 40) {
      // The reader moved away from the tail; hold their position until Jump to latest.
      followTail.value = false
      return
    }
    jumpToLatest()
  }

  let observer: ResizeObserver | undefined
  onMounted(() => {
    if (!transcript.value || !column.value || typeof ResizeObserver === 'undefined') return
    observer = new ResizeObserver(() => {
      if (!canFollow()) return
      if (followTail.value) void followLatest()
      else if (transcript.value && distanceFromTail(transcript.value) < 2) updateFollow()
    })
    observer.observe(transcript.value)
    observer.observe(column.value)
  })
  onUnmounted(() => observer?.disconnect())
  return { transcript, column, followTail, updateFollow, jumpToLatest, followLatest }
}
