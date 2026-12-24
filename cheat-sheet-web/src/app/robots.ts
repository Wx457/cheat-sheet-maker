import type { MetadataRoute } from 'next'
import { SITE_URL } from '@/lib/site'

// Only the public pages are meant for search; the app pages need sign-in and just redirect.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/courses', '/editor', '/sign-in', '/sign-up', '/sign-out'],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
  }
}
