export interface StoreProfile {
  id: string;
  slug: string;
  name: string;
  status: 'ACTIVE' | 'SUSPENDED';
  currency: string;
  timezone: string;
  defaultLocale: string;
  settings: {
    contactEmail: string | null;
    contactPhone: string | null;
    primaryColor: string | null;
    logoUrl: string | null;
    supportedLocales: string[];
    flatShippingAmount: number;
    freeShippingThreshold: number | null;
    cashOnDeliveryEnabled: boolean;
  };
}
