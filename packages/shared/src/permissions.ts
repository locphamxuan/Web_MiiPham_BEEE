export const Permission = {
  DashboardView: 'dashboard.view',
  CatalogRead: 'catalog.read',
  CatalogWrite: 'catalog.write',
  CatalogPublish: 'catalog.publish',
  PricingWrite: 'pricing.write',
  CostView: 'cost.view',
  SupplierRead: 'supplier.read',
  SupplierWrite: 'supplier.write',
  InventoryRead: 'inventory.read',
  InventoryWrite: 'inventory.write',
  /** Goods receipts: read/write covers the importer's own receipts; approve reviews everyone's. */
  ReceiptRead: 'receipt.read',
  ReceiptWrite: 'receipt.write',
  ReceiptApprove: 'receipt.approve',
  CustomerRead: 'customer.read',
  CustomerWrite: 'customer.write',
  RfqRead: 'rfq.read',
  RfqWrite: 'rfq.write',
  OrderRead: 'order.read',
  OrderWrite: 'order.write',
  OrderFulfill: 'order.fulfill',
  PaymentWrite: 'payment.write',
  CmsWrite: 'cms.write',
  MediaWrite: 'media.write',
  MarketingRead: 'marketing.read',
  MarketingWrite: 'marketing.write',
  MarketingApprove: 'marketing.approve',
  SocialConnect: 'social.connect',
  AdsManage: 'ads.manage',
  AdsApprove: 'ads.approve',
  ReportView: 'report.view',
  ReportExport: 'report.export',
  StaffManage: 'staff.manage',
  AuditView: 'audit.view',
  SettingsWrite: 'settings.write',
} as const;
export type Permission = (typeof Permission)[keyof typeof Permission];

export const ALL_PERMISSIONS = Object.values(Permission) as Permission[];

export const RoleCode = { Owner: 'OWNER', Sales: 'SALES', Warehouse: 'WAREHOUSE', Marketing: 'MARKETING', Importer: 'IMPORTER' } as const;
export type RoleCode = (typeof RoleCode)[keyof typeof RoleCode];

const P = Permission;
export const DEFAULT_ROLE_PERMISSIONS: Record<RoleCode, Permission[]> = {
  OWNER: ALL_PERMISSIONS,
  SALES: [
    P.DashboardView, P.CatalogRead, P.InventoryRead, P.CustomerRead, P.CustomerWrite,
    P.RfqRead, P.RfqWrite, P.OrderRead, P.OrderWrite, P.PaymentWrite, P.ReportView, P.ReportExport,
  ],
  WAREHOUSE: [P.DashboardView, P.CatalogRead, P.InventoryRead, P.InventoryWrite, P.OrderRead, P.OrderFulfill, P.SupplierRead],
  MARKETING: [
    P.DashboardView, P.CatalogRead, P.CmsWrite, P.MediaWrite, P.MarketingRead, P.MarketingWrite, P.AdsManage, P.ReportView,
  ],
  IMPORTER: [P.ReceiptRead, P.ReceiptWrite],
};
