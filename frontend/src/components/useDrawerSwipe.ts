import { useRef, type PointerEvent } from 'react'

/** 手指松开时关闭抽屉或回弹。竖向抽屉只从把手拖动，保留内容滚动。 */
export function useDrawerSwipe(direction: 'left' | 'right' | 'down', close: () => void) {
  const gesture = useRef<{ id: number; x: number; y: number; distance: number } | null>(null)
  const finish = (e: PointerEvent<HTMLElement>, canceled: boolean) => {
    const drag = gesture.current
    if (!drag || e.pointerId !== drag.id) return
    gesture.current = null
    e.currentTarget.style.removeProperty('--drawer-drag')
    e.currentTarget.removeAttribute('data-drawer-dragging')
    if (!canceled && drag.distance > 70) close()
  }

  return {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if (e.pointerType !== 'touch' || !e.isPrimary || !matchMedia('(width < 600px)').matches) return
      const target = e.target as Element
      if (direction === 'down' ? !target.closest('[data-drawer-handle]') : target.closest('button, a, input, textarea, select')) return
      gesture.current = { id: e.pointerId, x: e.clientX, y: e.clientY, distance: 0 }
      e.currentTarget.setPointerCapture(e.pointerId)
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      const drag = gesture.current
      if (!drag || e.pointerId !== drag.id) return
      const dx = e.clientX - drag.x
      const dy = e.clientY - drag.y
      const distance = direction === 'down' ? dy : direction === 'left' ? -dx : dx
      drag.distance = distance
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
      const offset = distance < 0 ? distance * .16 : distance
      e.currentTarget.setAttribute('data-drawer-dragging', '')
      e.currentTarget.style.setProperty('--drawer-drag', `${direction === 'left' ? -offset : offset}px`)
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => finish(e, false),
    onPointerCancel: (e: PointerEvent<HTMLElement>) => finish(e, true),
    onLostPointerCapture: (e: PointerEvent<HTMLElement>) => finish(e, true),
  }
}
