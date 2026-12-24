import type { MetadataRoute } from 'next'
import { SITE_URL } from '@/lib/site'

// No lastModified: new Date() is not allowed in a prerender with cacheComponents.
export default function sitemap(): MetadataRoute.Sitemap {
  return ['', '/support', '/privacy'].map((path) => ({ url: `${SITE_URL}${path}` }))
}
