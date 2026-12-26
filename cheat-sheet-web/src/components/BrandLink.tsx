import Link from 'next/link'

/** 登录后各页（编辑器 / 课程 / 版本列表）左上角的品牌名：品牌蓝绿、可点，回到 My courses；
 *  悬停时一道高光从左扫到右（.brand-shine，globals.css），与 Clerk 头像的悬停效果呼应 */
export default function BrandLink() {
  return (
    <Link href="/courses" title="My courses"
      className="brand-shine shrink-0 text-base font-semibold tracking-tight text-brand">
      cheatsheetgen.com
    </Link>
  )
}
