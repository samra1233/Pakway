import type { SourcingOrder, SourcingProductItem } from '../types/index.ts';

// The saved buyer name travels with the order, even when the delivery sheet is private.
export function orderCustomerName(order: Pick<SourcingOrder, 'buyerName'>): string {
  const name = typeof order.buyerName === 'string' ? order.buyerName.trim() : '';
  return name && !name.includes('@') ? name : 'Customer';
}

function asPrice(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const price = Number(value);
  return Number.isFinite(price) && price > 0 ? price : undefined;
}

function getDescriptionItemParts(description: string) {
  const segments = description
    .split(/(?=Product #\d+:)/g)
    .map((segment) => segment.replace(/^[\s•]+|[\s•]+$/g, ''))
    .filter((segment) => /^Product #\d+:/.test(segment));

  return segments.map((segment, index) => {
    const label = segment.match(/^Product #\d+:\s*(.*?)\s*\|\s*Qty:/s)?.[1] || '';
    const labeledProduct = label.match(/^(.*?)\s+\(([^()]*)\)$/s);
    const priceText = segment.match(/\|\s*Price Idea:\s*\$\s*([\d,]+(?:\.\d+)?)\s*USD/i)?.[1];
    const details = segment.match(/\s—\s*Details:\s*([\s\S]*)$/)?.[1]?.replace(/\s*•\s*$/, '').trim();
    return {
      id: `${index}`,
      title: labeledProduct?.[1]?.trim() || label.trim(),
      productType: labeledProduct?.[2]?.trim(),
      quantity: Number(segment.match(/\|\s*Qty:\s*(\d+)/i)?.[1]) || undefined,
      targetMarket: segment.match(/\|\s*Market:\s*([^|]+)/i)?.[1]?.trim(),
      estimatedPriceUSD: priceText ? asPrice(priceText.replace(/,/g, '')) : undefined,
      details,
    };
  });
}

export function getSourceRequestItems(order: SourcingOrder): SourcingProductItem[] {
  const savedItems = Array.isArray(order.items) ? order.items : [];
  const topLevelPrice = asPrice(order.estimatedPriceUSD);
  const describedItems = getDescriptionItemParts(order.description || '');

  if (savedItems.length > 0) {
    return savedItems.map((savedItem, index) => {
      const describedItem = describedItems[index];
      const itemPrice = asPrice(savedItem.estimatedPriceUSD);
      const estimatedPriceUSD = itemPrice ?? describedItem?.estimatedPriceUSD ??
        (savedItems.length === 1 ? topLevelPrice : undefined);
      return {
        ...savedItem,
        id: savedItem.id || `${order.id}-item-${index + 1}`,
        productType: savedItem.productType || describedItem?.productType || 'Custom Sourcing Item',
        title: savedItem.title || describedItem?.title || order.title,
        details: savedItem.details || describedItem?.details || order.description,
        targetMarket: savedItem.targetMarket || describedItem?.targetMarket || order.targetMarket || 'Lahore',
        quantity: Number(savedItem.quantity) > 0
          ? Number(savedItem.quantity)
          : describedItem?.quantity || order.quantity || 1,
        priceKnown: estimatedPriceUSD !== undefined,
        estimatedPriceUSD,
      };
    });
  }

  if (describedItems.length > 0) {
    return describedItems.map((item, index) => ({
      id: `${order.id}-item-${index + 1}`,
      productType: item.productType || 'Custom Sourcing Item',
      title: item.title || order.title,
      details: item.details || order.description,
      targetMarket: item.targetMarket || order.targetMarket || 'Lahore',
      quantity: item.quantity || order.quantity || 1,
      priceKnown: item.estimatedPriceUSD !== undefined,
      estimatedPriceUSD: item.estimatedPriceUSD,
      sourceImage: describedItems.length === 1 ? order.sourceImage : undefined,
    }));
  }

  const title = order.title || 'Custom Sourcing Item';
  const typeMatch = title.match(/\(([^)]+)\)$/);
  return [{
    id: `${order.id}-item-1`,
    productType: typeMatch?.[1] || 'Custom Sourcing Item',
    title: title.replace(/\s*\([^)]+\)$/, '').trim() || title,
    details: order.description || '',
    targetMarket: order.targetMarket || 'Lahore',
    quantity: order.quantity || 1,
    priceKnown: topLevelPrice !== undefined,
    estimatedPriceUSD: topLevelPrice,
    sourceImage: order.sourceImage,
  }];
}

export function getSourceRequestEstimateUSD(order: SourcingOrder): number | undefined {
  const topLevelPrice = asPrice(order.estimatedPriceUSD);
  if (topLevelPrice !== undefined) return topLevelPrice;
  const itemPrices = getSourceRequestItems(order)
    .filter((item) => item.priceKnown && item.estimatedPriceUSD !== undefined)
    .map((item) => Number(item.estimatedPriceUSD));
  if (!itemPrices.length) return undefined;
  const sum = itemPrices.reduce((total, price) => total + price, 0);
  return Number.isFinite(sum) && sum > 0 ? sum : undefined;
}

export function formatSourceRequestPrice(price: number): string {
  return new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(price);
}
