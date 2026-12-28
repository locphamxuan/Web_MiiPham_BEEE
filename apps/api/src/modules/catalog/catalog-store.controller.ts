import { Controller, Get, Header, Param } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ZQuery } from '../../common/pipes/zod.pipe.js';
import { CatalogStoreService, storeFacetQuery, StoreFacetQuery, storeProductQuery, StoreProductQuery } from './catalog-store.service.js';

const CACHE = 'public, max-age=30, stale-while-revalidate=120';

@ApiTags('store/catalog')
@Controller('store')
export class CatalogStoreController {
  constructor(private readonly catalog: CatalogStoreService) {}

  @Get('categories')
  @Header('Cache-Control', CACHE)
  categories() {
    return this.catalog.categoryTree();
  }

  @Get('brands')
  @Header('Cache-Control', CACHE)
  brands() {
    return this.catalog.brands();
  }

  @Get('products')
  @Header('Cache-Control', CACHE)
  products(@ZQuery(storeProductQuery) q: StoreProductQuery) {
    return this.catalog.listProducts(q);
  }

  /** Must stay above products/:slug, which would otherwise match "facets". */
  @Get('products/facets')
  @Header('Cache-Control', CACHE)
  facets(@ZQuery(storeFacetQuery) q: StoreFacetQuery) {
    return this.catalog.facets(q);
  }

  @Get('products/:slug')
  @Header('Cache-Control', CACHE)
  product(@Param('slug') slug: string) {
    return this.catalog.productBySlug(slug);
  }

  @Get('products/:slug/related')
  @Header('Cache-Control', CACHE)
  related(@Param('slug') slug: string) {
    return this.catalog.related(slug);
  }

  @Get('sitemap/products')
  sitemap() {
    return this.catalog.sitemap();
  }
}
