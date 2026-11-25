import * as React from "react"

const MOBILE_BREAKPOINT = 768

export function useIsMobile() {
  const [isMobile, setIsMobile] = React.useState<boolean | undefined>(undefined)

  React.useEffect(() => {
    const mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`)
    const onChange = () => {
      setIsMobile(window.innerWidth < MOBILE_BREAKPOINT)
    }
    mql.addEventListener("change", onChange)
    setIsMobile(window.innerWidth < MOBILE_BREAKPOINT)
    return () => mql.removeEventListener("change", onChange)
  }, [])

  return !!isMobile
}

const XL_BREAKPOINT = 1280

export function useIsXl() {
  const [isXl, setIsXl] = React.useState<boolean | undefined>(undefined)

  React.useEffect(() => {
    const mql = window.matchMedia(`(min-width: ${XL_BREAKPOINT}px)`)
    const onChange = () => {
      setIsXl(window.innerWidth >= XL_BREAKPOINT)
    }
    mql.addEventListener("change", onChange)
    setIsXl(window.innerWidth >= XL_BREAKPOINT)
    return () => mql.removeEventListener("change", onChange)
  }, [])

  return !!isXl
}
