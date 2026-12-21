'use client'

import Link from 'next/link'
import { useAuth } from '@clerk/nextjs'

// 落地页上的登录入口：已登录 → My courses，未登录 → Sign in。
// 用客户端 hook（同 SignInGate）：服务端读登录态会让整页在 cacheComponents 下变成动态渲染。
export default function LandingAuthLink({ className }: { className: string }) {
  const { isLoaded, isSignedIn } = useAuth()
  if (!isLoaded) return <span className={`${className} invisible`}>Sign in</span>
  return isSignedIn
    ? <Link href="/courses" className={className}>My courses</Link>
    : <Link href="/sign-in" className={className}>Sign in</Link>
}
