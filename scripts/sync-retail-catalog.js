#!/usr/bin/env node

/**
 * Sync Shopify Products to Google Retail API Catalog
 * This enables Google Recommendations AI to provide personalized recommendations
 */

const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

const { getProductClient, BRANCH_PATH, PROJECT_ID } = require('./retail-auth');

const SHOPIFY_STORE = process.env.SHOPIFY_STORE_URL;
const SHOPIFY_TOKEN = process.env.SHOPIFY_ACCESS_TOKEN;
const API_VERSION = '2024-01';

// ═══════════════════════════════════════════════════════════════════════════
// SHOPIFY API
// ═══════════════════════════════════════════════════════════════════════════

async function shopifyGraphQL(query, variables = {}) {
  const response = await fetch(
    `https://${SHOPIFY_STORE}/admin/api/${API_VERSION}/graphql.json`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Access-Token': SHOPIFY_TOKEN,
      },
      body: JSON.stringify({ query, variables }),
    }
  );

  const data = await response.json();
  if (data.errors) {
    throw new Error(`GraphQL error: ${JSON.stringify(data.errors)}`);
  }
  return data.data;
}

async function fetchActiveProducts() {
  console.log('📥 Fetching active products from Shopify...\n');
  const products = [];
  let cursor = null;
  let pageCount = 0;

  const query = `
    query($cursor: String) {
      products(first: 50, after: $cursor, query: "status:active") {
        pageInfo {
          hasNextPage
          endCursor
        }
        edges {
          node {
            id
            title
            handle
            description
            productType
            vendor
            tags
            status
            onlineStoreUrl
            featuredImage {
              url
            }
            images(first: 5) {
              edges {
                node {
                  url
                }
              }
            }
            variants(first: 100) {
              edges {
                node {
                  id
                  title
                  sku
                  price
                  compareAtPrice
                  availableForSale
                  inventoryQuantity
                }
              }
            }
            metafields(first: 20) {
              edges {
                node {
                  namespace
                  key
                  value
                }
              }
            }
          }
        }
      }
    }
  `;

  do {
    const result = await shopifyGraphQL(query, { cursor });
    const edges = result.products.edges;

    for (const edge of edges) {
      const product = edge.node;

      // Parse metafields
      const metafields = {};
      for (const mf of product.metafields.edges) {
        const key = `${mf.node.namespace}.${mf.node.key}`;
        metafields[key] = mf.node.value;
      }

      // Parse images
      const images = product.images.edges.map(img => img.node.url);

      // Parse variants
      const variants = product.variants.edges.map(v => ({
        id: v.node.id.replace('gid://shopify/ProductVariant/', ''),
        title: v.node.title,
        sku: v.node.sku,
        price: parseFloat(v.node.price),
        compareAtPrice: v.node.compareAtPrice ? parseFloat(v.node.compareAtPrice) : null,
        available: v.node.availableForSale,
        inventory: v.node.inventoryQuantity
      }));

      products.push({
        id: product.id.replace('gid://shopify/Product/', ''),
        title: product.title,
        handle: product.handle,
        description: product.description,
        productType: product.productType,
        vendor: product.vendor,
        tags: product.tags,
        url: product.onlineStoreUrl || `https://innerunionhome.com/products/${product.handle}`,
        featuredImage: product.featuredImage?.url,
        images,
        variants,
        metafields
      });
    }

    pageCount++;
    cursor = result.products.pageInfo.hasNextPage ? result.products.pageInfo.endCursor : null;
    process.stdout.write(`\r  Fetched ${products.length} products...`);
  } while (cursor);

  console.log(`\n✅ Found ${products.length} active products\n`);
  return products;
}

// ═══════════════════════════════════════════════════════════════════════════
// CONVERT TO GOOGLE RETAIL FORMAT
// ═══════════════════════════════════════════════════════════════════════════

function parseMetafieldList(value) {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [value];
  }
}

function convertToRetailProduct(shopifyProduct) {
  // Get primary variant for pricing
  const primaryVariant = shopifyProduct.variants[0];
  if (!primaryVariant) return null;

  // Extract metafield values
  const style = parseMetafieldList(shopifyProduct.metafields['custom.decoration_style'])[0] || '';
  const room = parseMetafieldList(shopifyProduct.metafields['custom.itemroom'])[0] || '';
  const material = parseMetafieldList(shopifyProduct.metafields['custom.productmaterials'])[0] || '';
  const color = parseMetafieldList(shopifyProduct.metafields['custom.itemcolor'])[0] || '';
  const vibe = shopifyProduct.metafields['custom.product_vibe'] || '';

  // Build categories from metafields
  const categories = [];
  if (shopifyProduct.productType) {
    categories.push(`Home > Decor > ${shopifyProduct.productType}`);
  }
  if (room) {
    categories.push(`Home > Rooms > ${room}`);
  }
  if (style) {
    categories.push(`Home > Styles > ${style}`);
  }

  // Determine availability
  const hasAvailableVariant = shopifyProduct.variants.some(v => v.available);
  const availability = hasAvailableVariant ? 'IN_STOCK' : 'OUT_OF_STOCK';

  // Build product object for Google Retail
  const retailProduct = {
    name: `${BRANCH_PATH}/products/${shopifyProduct.id}`,
    id: shopifyProduct.id,
    type: 'PRIMARY',
    primaryProductId: shopifyProduct.id,
    categories: categories.length > 0 ? categories : ['Home > Decor'],
    title: shopifyProduct.title,
    description: shopifyProduct.description || '',
    uri: shopifyProduct.url,
    availability,
    priceInfo: {
      currencyCode: 'EUR',
      price: primaryVariant.price,
      originalPrice: primaryVariant.compareAtPrice || primaryVariant.price
    }
  };

  // Add images
  if (shopifyProduct.images.length > 0) {
    retailProduct.images = shopifyProduct.images.slice(0, 5).map(url => ({
      uri: url,
      height: 800,
      width: 800
    }));
  }

  // Add attributes for better recommendations
  retailProduct.attributes = {};

  if (style) {
    retailProduct.attributes.style = { text: [style] };
  }
  if (room) {
    retailProduct.attributes.room = { text: [room] };
  }
  if (material) {
    retailProduct.attributes.material = { text: [material] };
  }
  if (color) {
    retailProduct.attributes.color = { text: [color] };
  }
  if (vibe) {
    retailProduct.attributes.vibe = { text: [vibe] };
  }
  if (shopifyProduct.vendor) {
    retailProduct.attributes.vendor = { text: [shopifyProduct.vendor] };
  }
  if (shopifyProduct.productType) {
    retailProduct.attributes.product_type = { text: [shopifyProduct.productType] };
  }
  if (shopifyProduct.tags.length > 0) {
    retailProduct.attributes.tags = { text: shopifyProduct.tags.slice(0, 10) };
  }

  return retailProduct;
}

// ═══════════════════════════════════════════════════════════════════════════
// SYNC TO GOOGLE RETAIL
// ═══════════════════════════════════════════════════════════════════════════

async function syncToGoogleRetail(products, dryRun = false) {
  console.log(`🔄 Syncing ${products.length} products to Google Retail API...\n`);

  if (dryRun) {
    console.log('🔍 DRY RUN MODE - No changes will be made\n');
    const sample = products.slice(0, 3).map(convertToRetailProduct).filter(Boolean);
    console.log('Sample converted products:');
    console.log(JSON.stringify(sample, null, 2));
    return { success: 0, failed: 0, skipped: products.length };
  }

  const client = getProductClient();
  let success = 0;
  let failed = 0;
  const errors = [];

  for (let i = 0; i < products.length; i++) {
    const shopifyProduct = products[i];

    try {
      const retailProduct = convertToRetailProduct(shopifyProduct);
      if (!retailProduct) {
        failed++;
        continue;
      }

      // Use createProduct or updateProduct (import handles both)
      await client.createProduct({
        parent: BRANCH_PATH,
        productId: shopifyProduct.id,
        product: retailProduct
      });

      success++;
      process.stdout.write(`\r  Synced ${success}/${products.length} products...`);

      // Rate limiting
      await new Promise(resolve => setTimeout(resolve, 100));

    } catch (error) {
      // If product already exists, try updating instead
      if (error.code === 6) { // ALREADY_EXISTS
        try {
          const retailProduct = convertToRetailProduct(shopifyProduct);
          await client.updateProduct({
            product: retailProduct,
            updateMask: {
              paths: ['title', 'description', 'categories', 'attributes', 'price_info', 'availability', 'images', 'uri']
            }
          });
          success++;
        } catch (updateError) {
          failed++;
          errors.push({
            productId: shopifyProduct.id,
            title: shopifyProduct.title,
            error: updateError.message
          });
        }
      } else {
        failed++;
        errors.push({
          productId: shopifyProduct.id,
          title: shopifyProduct.title,
          error: error.message
        });
      }
    }
  }

  console.log('\n');

  // Save errors if any
  if (errors.length > 0) {
    const errorPath = path.join(__dirname, '../output', `retail-sync-errors-${Date.now()}.json`);
    fs.mkdirSync(path.dirname(errorPath), { recursive: true });
    fs.writeFileSync(errorPath, JSON.stringify(errors, null, 2));
    console.log(`⚠️  ${failed} errors saved to: ${errorPath}`);
  }

  return { success, failed, skipped: 0 };
}

// ═══════════════════════════════════════════════════════════════════════════
// MAIN
// ═══════════════════════════════════════════════════════════════════════════

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const limit = args.find(a => a.startsWith('--limit='));
  const maxProducts = limit ? parseInt(limit.split('=')[1]) : Infinity;

  console.log('═══════════════════════════════════════════════════════════');
  console.log('      SYNC SHOPIFY PRODUCTS TO GOOGLE RETAIL API');
  console.log('═══════════════════════════════════════════════════════════\n');

  console.log(`Project: ${PROJECT_ID}`);
  console.log(`Branch: ${BRANCH_PATH}\n`);

  try {
    // Fetch products from Shopify
    let products = await fetchActiveProducts();

    if (maxProducts < Infinity) {
      products = products.slice(0, maxProducts);
      console.log(`⚡ Limited to ${maxProducts} products for testing\n`);
    }

    // Sync to Google Retail
    const result = await syncToGoogleRetail(products, dryRun);

    console.log('═══════════════════════════════════════════════════════════');
    console.log('                         SUMMARY');
    console.log('═══════════════════════════════════════════════════════════\n');
    console.log(`  Total products:     ${products.length}`);
    console.log(`  Successfully synced: ${result.success}`);
    console.log(`  Failed:             ${result.failed}`);
    console.log(`  Skipped:            ${result.skipped}\n`);

    if (dryRun) {
      console.log('💡 Run without --dry-run to sync products\n');
    }

  } catch (error) {
    console.error('❌ Error:', error.message);
    process.exit(1);
  }
}

main();
