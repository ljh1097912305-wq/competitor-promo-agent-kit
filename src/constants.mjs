export const PACKAGE_NAME = "competitor-promo-agent-kit";
export const PACKAGE_VERSION = "0.3.0";
export const MAX_SCREENSHOTS_PER_BRAND = 3;
export const DEFAULT_VIEWPORT = Object.freeze({ width: 1440, height: 900 });
export const DEFAULT_TIMEOUT_MS = 45_000;
export const DEFAULT_VISIBLE_TEXT_LIMIT = 20_000;

export const PROMOTION_KEYWORDS =
  /\b(sale|deal|offer|save|saving|discount|coupon|promo|promotion|clearance|bundle|gift|free|prime|holiday|anniversary|summer|winter|spring|fall|black friday|cyber monday|independence day|memorial day|labor day)\b|促销|优惠|折扣|满减|赠品|大促|限时|立减|清仓/i;
