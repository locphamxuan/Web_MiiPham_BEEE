import { PrismaService } from '../../prisma/prisma.service.js';

/** Accent-insensitive search on product name, SKU and brand (uses trigram indexes). */
export async function searchProductIds(prisma: PrismaService, q: string, publishedOnly: boolean): Promise<string[]> {
  const escaped = q.replace(/[\\%_]/g, (c) => '\\' + c);
  const term = `%${escaped}%`;
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT DISTINCT p.id FROM "Product" p
    LEFT JOIN "ProductVariant" v ON v."productId" = p.id AND v."deletedAt" IS NULL
    LEFT JOIN "Brand" b ON b.id = p."brandId"
    WHERE p."deletedAt" IS NULL
      AND (${!publishedOnly} OR p.status = 'PUBLISHED')
      AND (
        lower(immutable_unaccent(p.name)) LIKE lower(immutable_unaccent(${term}))
        OR lower(v.sku) LIKE lower(${term})
        OR lower(immutable_unaccent(coalesce(b.name, ''))) LIKE lower(immutable_unaccent(${term}))
      )
    LIMIT 2000`;
  return rows.map((r) => r.id);
}
