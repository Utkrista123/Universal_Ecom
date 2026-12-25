export interface DemoCategoryDefinition {
  slug: string;
  name: string;
  parentSlug?: string;
  position: number;
}

export interface DemoVariantDefinition {
  title: string;
  sku: string;
  priceAmount: number;
  compareAtAmount?: number;
  trackStock?: boolean;
  status?: 'ACTIVE' | 'INACTIVE';
  quantityOnHand?: number;
  allowBackorder?: boolean;
  lowStockThreshold?: number;
  weightGrams?: number;
  optionValues?: string[];
}

export interface DemoProductDefinition {
  title: string;
  slug: string;
  description: string;
  categorySlug: string;
  status?: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
  imageCount?: 1 | 2 | 3;
  variants: DemoVariantDefinition[];
  seoTitle?: string;
  seoDescription?: string;
  attributes?: Record<string, string | number | boolean>;
  options?: { name: string; values: string[] }[];
}

export interface DemoCatalogDefinition {
  categories: DemoCategoryDefinition[];
  products: DemoProductDefinition[];
}

export function demoVariantOptionKey(optionValueIds: string[]): string {
  return [...new Set(optionValueIds)].sort().join(',');
}

const sizes = (prefix: string, title: string, priceAmount: number): DemoVariantDefinition[] =>
  ['S', 'M', 'L'].map((size, index) => ({
    title: `${size} / ${title}`,
    sku: `${prefix}-${size}`,
    priceAmount: priceAmount + index * 10000,
    quantityOnHand: 8 + index * 3,
    lowStockThreshold: 3,
  }));

const fashionCategories: DemoCategoryDefinition[] = [
  { slug: 'apparel', name: 'Apparel', position: 1 },
  { slug: 'tops', name: 'Tops', parentSlug: 'apparel', position: 1 },
  { slug: 'bottoms', name: 'Bottoms', position: 2 },
  { slug: 'accessories', name: 'Accessories', position: 3 },
  { slug: 'bags', name: 'Bags', position: 4 },
  { slug: 'footwear', name: 'Footwear', position: 5 },
];

const fashionProducts: DemoProductDefinition[] = [
  {
    title: 'Kathmandu Cotton Tee',
    slug: 'cotton-tee',
    description: 'Soft everyday cotton.\n\n- Relaxed fit\n- Locally inspired colors',
    categorySlug: 'tops',
    imageCount: 3,
    variants: sizes('TS-BLUE', 'Blue', 150000),
  },
  {
    title: 'Himalayan Graphic Tee',
    slug: 'himalayan-graphic-tee',
    description: 'A soft tee with a mountain line print.',
    categorySlug: 'tops',
    variants: sizes('TS-HIM', 'Charcoal', 185000),
  },
  {
    title: 'Everyday Pocket Tee',
    slug: 'pocket-tee',
    description: 'A light cotton staple for warm days.',
    categorySlug: 'tops',
    variants: [
      { title: 'White / M', sku: 'TS-POCKET-WHT-M', priceAmount: 135000, quantityOnHand: 12 },
      { title: 'Olive / M', sku: 'TS-POCKET-OLV-M', priceAmount: 135000, quantityOnHand: 7 },
    ],
  },
  {
    title: 'Monsoon Zip Hoodie',
    slug: 'zip-hoodie',
    description: 'Midweight fleece for cool evenings.',
    categorySlug: 'tops',
    variants: [
      {
        title: 'Black / M',
        sku: 'HD-ZIP-BLK-M',
        priceAmount: 420000,
        compareAtAmount: 480000,
        quantityOnHand: 9,
      },
      { title: 'Black / L', sku: 'HD-ZIP-BLK-L', priceAmount: 420000, quantityOnHand: 5 },
      { title: 'Stone / M', sku: 'HD-ZIP-STN-M', priceAmount: 420000, quantityOnHand: 4 },
    ],
  },
  {
    title: 'Trail Fleece Hoodie',
    slug: 'trail-fleece-hoodie',
    description: 'Warm brushed fleece with a roomy hood.',
    categorySlug: 'tops',
    variants: sizes('HD-TRAIL', 'Navy', 465000),
  },
  {
    title: 'Lalitpur Crew Sweatshirt',
    slug: 'crew-sweatshirt',
    description: 'A comfortable layer with ribbed cuffs.',
    categorySlug: 'tops',
    variants: [
      { title: 'Rust / M', sku: 'SW-RUST-M', priceAmount: 395000, quantityOnHand: 6 },
      { title: 'Rust / L', sku: 'SW-RUST-L', priceAmount: 395000, quantityOnHand: 4 },
    ],
  },
  {
    title: 'Straight Fit Denim',
    slug: 'straight-denim',
    description: 'Durable denim with a classic straight leg.',
    categorySlug: 'bottoms',
    variants: sizes('JN-STRAIGHT', 'Indigo', 520000),
  },
  {
    title: 'Everyday Chinos',
    slug: 'everyday-chinos',
    description: 'Easy chinos for work and weekends.',
    categorySlug: 'bottoms',
    variants: [
      { title: 'Khaki / 32', sku: 'CH-KHAKI-32', priceAmount: 440000, quantityOnHand: 7 },
      { title: 'Khaki / 34', sku: 'CH-KHAKI-34', priceAmount: 440000, quantityOnHand: 5 },
    ],
  },
  {
    title: 'Relaxed Linen Trousers',
    slug: 'linen-trousers',
    description: 'Breathable linen blend with a relaxed cut.',
    categorySlug: 'bottoms',
    variants: sizes('LN-TR', 'Sand', 480000),
  },
  {
    title: 'Classic Canvas Cap',
    slug: 'canvas-cap',
    description: 'Adjustable cotton canvas cap.',
    categorySlug: 'accessories',
    variants: [
      { title: 'Forest Green', sku: 'CAP-FOR-GRN', priceAmount: 145000, quantityOnHand: 13 },
      { title: 'Navy', sku: 'CAP-NVY', priceAmount: 145000, quantityOnHand: 8 },
    ],
  },
  {
    title: 'Woven Everyday Belt',
    slug: 'woven-belt',
    description: 'Flexible woven belt with a matte buckle.',
    categorySlug: 'accessories',
    variants: [{ title: 'Brown / M', sku: 'BLT-BRN-M', priceAmount: 175000, quantityOnHand: 5 }],
  },
  {
    title: 'Merino Blend Beanie',
    slug: 'merino-beanie',
    description: 'Soft knit beanie for crisp mornings.',
    categorySlug: 'accessories',
    variants: [{ title: 'Maroon', sku: 'BN-MRN', priceAmount: 195000, quantityOnHand: 4 }],
  },
  {
    title: 'Pokhara Daypack',
    slug: 'daypack',
    description: 'A practical 18L pack for day trips.',
    categorySlug: 'bags',
    imageCount: 3,
    variants: [
      { title: 'Slate', sku: 'BAG-DAY-SLT', priceAmount: 690000, quantityOnHand: 5 },
      { title: 'Moss', sku: 'BAG-DAY-MOS', priceAmount: 690000, quantityOnHand: 3 },
    ],
  },
  {
    title: 'Market Tote',
    slug: 'market-tote',
    description: 'Reusable canvas tote with reinforced handles.',
    categorySlug: 'bags',
    variants: [{ title: 'Natural', sku: 'BAG-TOTE-NAT', priceAmount: 165000, trackStock: false }],
  },
  {
    title: 'Leather Card Wallet',
    slug: 'card-wallet',
    description: 'Compact wallet made for daily carry.',
    categorySlug: 'bags',
    variants: [{ title: 'Cognac', sku: 'WAL-CGN', priceAmount: 295000, quantityOnHand: 4 }],
  },
  {
    title: 'Everyday Canvas Sneaker',
    slug: 'canvas-sneaker',
    description: 'Low-top canvas shoes with a cushioned footbed.',
    categorySlug: 'footwear',
    variants: sizes('SH-CAN', 'Off White', 575000),
  },
  {
    title: 'Ridge Leather Sandal',
    slug: 'leather-sandal',
    description: 'Leather strap sandal for warm weather.',
    categorySlug: 'footwear',
    variants: [
      { title: 'Brown / 41', sku: 'SH-SAND-BRN-41', priceAmount: 620000, quantityOnHand: 4 },
      { title: 'Brown / 42', sku: 'SH-SAND-BRN-42', priceAmount: 620000, quantityOnHand: 0 },
    ],
  },
  {
    title: 'Gift Card',
    slug: 'gift-card',
    description: 'A simple gift for someone with their own style.',
    categorySlug: 'accessories',
    variants: [{ title: 'Rs 1,000', sku: 'GIFT-1000', priceAmount: 100000 }],
  },
  {
    title: 'Sample Overshirt',
    slug: 'sample-overshirt',
    description: 'A limited sample item for preview only.',
    categorySlug: 'tops',
    status: 'DRAFT',
    variants: [{ title: 'Olive / M', sku: 'SAMPLE-OVER-OLV-M', priceAmount: 550000 }],
  },
  {
    title: 'Archive Field Jacket',
    slug: 'archive-field-jacket',
    description: 'Past season field jacket, retained for records.',
    categorySlug: 'tops',
    status: 'ARCHIVED',
    variants: [{ title: 'Olive / L', sku: 'ARCH-FIELD-OLV-L', priceAmount: 850000 }],
  },
  {
    title: 'Sold Out Graphic Tee',
    slug: 'sold-out-graphic-tee',
    description: 'Currently unavailable in every size.',
    categorySlug: 'tops',
    variants: [
      { title: 'Black / M', sku: 'TS-SOLD-BLK-M', priceAmount: 175000, quantityOnHand: 0 },
      { title: 'Black / L', sku: 'TS-SOLD-BLK-L', priceAmount: 175000, quantityOnHand: 0 },
    ],
  },
  {
    title: 'Studio Track Jacket',
    slug: 'studio-track-jacket',
    description: 'Lightweight track jacket with a clean profile.',
    categorySlug: 'tops',
    variants: [
      { title: 'Black / M', sku: 'JK-TRACK-BLK-M', priceAmount: 590000, quantityOnHand: 5 },
      {
        title: 'Black / L',
        sku: 'JK-TRACK-BLK-L',
        priceAmount: 590000,
        status: 'INACTIVE',
        quantityOnHand: 2,
      },
    ],
  },
];

const electronicsCategories: DemoCategoryDefinition[] = [
  { slug: 'electronics', name: 'Electronics', position: 1 },
  { slug: 'audio', name: 'Audio', parentSlug: 'electronics', position: 1 },
  { slug: 'mobile-accessories', name: 'Mobile Accessories', position: 2 },
  { slug: 'smart-home', name: 'Smart Home', position: 3 },
  { slug: 'kitchen', name: 'Kitchen', position: 4 },
  { slug: 'lighting', name: 'Lighting', position: 5 },
];

const electronicsProducts: DemoProductDefinition[] = [
  {
    title: 'Valley Wireless Headphones',
    slug: 'wireless-headphones',
    description: 'Comfortable wireless listening for daily commutes.',
    categorySlug: 'audio',
    variants: [
      { title: 'Black', sku: 'AUD-HP-BLK', priceAmount: 649000, quantityOnHand: 12 },
      { title: 'Cloud White', sku: 'AUD-HP-WHT', priceAmount: 649000, quantityOnHand: 7 },
    ],
  },
  {
    title: 'Pocket Bluetooth Speaker',
    slug: 'bluetooth-speaker',
    description: 'Portable sound with a splash-resistant shell.',
    categorySlug: 'audio',
    variants: [
      {
        title: 'Charcoal',
        sku: 'AUD-SPK-CHR',
        priceAmount: 385000,
        compareAtAmount: 449000,
        quantityOnHand: 8,
      },
    ],
  },
  {
    title: 'USB-C Fast Charger',
    slug: 'usb-c-fast-charger',
    description: 'Compact 30W USB-C charger for phones and tablets.',
    categorySlug: 'mobile-accessories',
    variants: [
      { title: 'White / 30W', sku: 'CHG-USBC-30-WHT', priceAmount: 225000, quantityOnHand: 20 },
    ],
  },
  {
    title: 'Braided USB-C Cable',
    slug: 'braided-usb-c-cable',
    description: 'Durable 1.5 metre charging and sync cable.',
    categorySlug: 'mobile-accessories',
    variants: [
      { title: 'Graphite / 1.5m', sku: 'CAB-USBC-GRY-15', priceAmount: 85000, quantityOnHand: 26 },
    ],
  },
  {
    title: 'Magnetic Phone Stand',
    slug: 'magnetic-phone-stand',
    description: 'Adjustable desk stand with a stable weighted base.',
    categorySlug: 'mobile-accessories',
    variants: [{ title: 'Silver', sku: 'ACC-STAND-SLV', priceAmount: 195000, quantityOnHand: 9 }],
  },
  {
    title: 'Pulse Smart Watch',
    slug: 'smart-watch',
    description: 'Everyday activity tracking and message notifications.',
    categorySlug: 'electronics',
    imageCount: 3,
    variants: [
      { title: 'Black / 42mm', sku: 'WAT-PULSE-BLK-42', priceAmount: 899000, quantityOnHand: 5 },
      { title: 'Rose / 42mm', sku: 'WAT-PULSE-ROS-42', priceAmount: 899000, quantityOnHand: 3 },
    ],
  },
  {
    title: 'Wi-Fi Smart Plug',
    slug: 'smart-plug',
    description: 'Schedule and switch compatible appliances from your phone.',
    categorySlug: 'smart-home',
    variants: [
      { title: 'Single Pack', sku: 'HOME-PLUG-1', priceAmount: 245000, quantityOnHand: 10 },
    ],
  },
  {
    title: 'Room Temperature Sensor',
    slug: 'temperature-sensor',
    description: 'A compact sensor for indoor temperature and humidity.',
    categorySlug: 'smart-home',
    variants: [{ title: 'White', sku: 'HOME-SENSOR-WHT', priceAmount: 365000, quantityOnHand: 6 }],
  },
  {
    title: 'Digital Rice Cooker',
    slug: 'digital-rice-cooker',
    description: 'A family-size cooker with simple one-touch programs.',
    categorySlug: 'kitchen',
    variants: [
      { title: '1.8L / White', sku: 'KIT-RICE-18-WHT', priceAmount: 749000, quantityOnHand: 4 },
    ],
  },
  {
    title: 'Steel Electric Kettle',
    slug: 'electric-kettle',
    description: 'Fast boiling kettle with an automatic shut-off.',
    categorySlug: 'kitchen',
    variants: [
      { title: '1.7L / Steel', sku: 'KIT-KET-17-SS', priceAmount: 425000, quantityOnHand: 8 },
    ],
  },
  {
    title: 'Compact Hand Blender',
    slug: 'hand-blender',
    description: 'A practical blender for soups, sauces, and smoothies.',
    categorySlug: 'kitchen',
    variants: [
      { title: 'White', sku: 'KIT-BLEND-HAND-WHT', priceAmount: 525000, quantityOnHand: 3 },
    ],
  },
  {
    title: 'Warm Glow Desk Lamp',
    slug: 'desk-lamp',
    description: 'Adjustable LED lamp for focused evening work.',
    categorySlug: 'lighting',
    variants: [{ title: 'Warm White', sku: 'LGT-DESK-WW', priceAmount: 335000, quantityOnHand: 7 }],
  },
  {
    title: 'Rechargeable Lantern',
    slug: 'rechargeable-lantern',
    description: 'Portable light for balconies, camping, or power cuts.',
    categorySlug: 'lighting',
    variants: [{ title: 'Olive', sku: 'LGT-LANT-OLV', priceAmount: 395000, trackStock: false }],
  },
  {
    title: 'Gift Card',
    slug: 'gift-card',
    description: 'A flexible gift for any room or routine.',
    categorySlug: 'smart-home',
    variants: [{ title: 'Rs 2,000', sku: 'GIFT-2000', priceAmount: 200000 }],
  },
  {
    title: 'Previous Model Earbuds',
    slug: 'previous-model-earbuds',
    description: 'Older earbud model retained for catalog history.',
    categorySlug: 'audio',
    status: 'ARCHIVED',
    variants: [{ title: 'Black', sku: 'AUD-EAR-OLD-BLK', priceAmount: 495000 }],
  },
  {
    title: 'Demo Smart Display',
    slug: 'demo-smart-display',
    description: 'Preview listing for a future smart display.',
    categorySlug: 'smart-home',
    status: 'DRAFT',
    variants: [{ title: '7 inch', sku: 'HOME-DISPLAY-7', priceAmount: 1250000 }],
  },
  {
    title: 'Sold Out Desk Lamp',
    slug: 'sold-out-desk-lamp',
    description: 'This lamp is temporarily out of stock.',
    categorySlug: 'lighting',
    variants: [{ title: 'Black', sku: 'LGT-DESK-BLK', priceAmount: 365000, quantityOnHand: 0 }],
  },
  {
    title: 'Soundbar Mini',
    slug: 'soundbar-mini',
    description: 'A compact speaker bar for a small living room setup.',
    categorySlug: 'audio',
    variants: [
      { title: 'Black', sku: 'AUD-SBAR-MINI-BLK', priceAmount: 795000, quantityOnHand: 4 },
      {
        title: 'Graphite',
        sku: 'AUD-SBAR-MINI-GRY',
        priceAmount: 795000,
        status: 'INACTIVE',
        quantityOnHand: 2,
      },
    ],
  },
];

const extraFashionProducts: DemoProductDefinition[] = Array.from({ length: 12 }, (_, index) => ({
  title: `Valley Studio Essential ${index + 1}`,
  slug: `valley-studio-essential-${index + 1}`,
  description: `A versatile fashion layer for Store A demo look ${index + 1}.`,
  categorySlug: ['tops', 'bottoms', 'accessories', 'bags', 'footwear'][index % 5]!,
  seoTitle: `Store A Essential ${index + 1}`,
  seoDescription: `A practical Store A fashion essential in demo look ${index + 1}.`,
  attributes: { material: index % 2 === 0 ? 'cotton' : 'canvas', demoIndex: index + 1 },
  variants: [
    {
      title: 'Standard',
      sku: `A-ESS-${String(index + 1).padStart(2, '0')}-STD`,
      priceAmount: 250000 + (index % 4) * 50000,
      compareAtAmount: index % 3 === 0 ? 500000 + (index % 4) * 50000 : undefined,
      quantityOnHand: index === 4 ? 0 : 6,
      trackStock: index === 5 ? false : true,
      weightGrams: 180 + index * 20,
      ...(index === 0 ? { optionValues: ['Navy'] } : {}),
    },
    ...(index === 1
      ? [
          {
            title: 'Inactive sample',
            sku: 'A-ESS-02-INACTIVE',
            priceAmount: 225000,
            status: 'INACTIVE' as const,
          },
        ]
      : []),
  ],
  ...(index === 0 ? { options: [{ name: 'Color', values: ['Navy', 'Stone'] }] } : {}),
}));

const extraElectronicsProducts: DemoProductDefinition[] = Array.from(
  { length: 14 },
  (_, index) => ({
    title: `Himalayan Home Device ${index + 1}`,
    slug: `himalayan-home-device-${index + 1}`,
    description: `A dependable electronics and home demo product for Store B, number ${index + 1}.`,
    categorySlug: ['audio', 'mobile-accessories', 'smart-home', 'kitchen', 'lighting'][index % 5]!,
    seoTitle: `Store B Home Device ${index + 1}`,
    seoDescription: `A useful Store B electronics and home product, demo item ${index + 1}.`,
    attributes: { finish: index % 2 === 0 ? 'matte' : 'gloss', demoIndex: index + 1 },
    variants: [
      {
        title: 'Standard',
        sku: `B-HOME-${String(index + 1).padStart(2, '0')}-STD`,
        priceAmount: 300000 + (index % 5) * 75000,
        compareAtAmount: index % 4 === 0 ? 450000 + (index % 5) * 75000 : undefined,
        quantityOnHand: index === 3 ? 0 : 5,
        trackStock: index === 6 ? false : true,
        weightGrams: 250 + index * 30,
        ...(index === 0 ? { optionValues: ['Black'] } : {}),
      },
    ],
    ...(index === 0 ? { options: [{ name: 'Finish', values: ['Black', 'White'] }] } : {}),
  }),
);

export const demoCatalogs: Record<'store-a' | 'store-b', DemoCatalogDefinition> = {
  'store-a': {
    categories: fashionCategories,
    products: [
      ...fashionProducts.slice(0, 11),
      fashionProducts[13]!,
      fashionProducts[15]!,
      fashionProducts[17]!,
      ...fashionProducts.slice(18, 22),
      ...extraFashionProducts,
    ],
  },
  'store-b': {
    categories: electronicsCategories,
    products: [
      ...electronicsProducts.slice(0, 10),
      ...electronicsProducts.slice(12, 18),
      ...extraElectronicsProducts,
    ],
  },
};

export function demoImageUrl(seed: string): string {
  return `https://picsum.photos/seed/${encodeURIComponent(seed)}/800/800`;
}
