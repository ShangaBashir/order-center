import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate, useParams, useLocation, useSearchParams } from 'react-router-dom';
import {
  PlusCircle, Plus, Trash2, CheckCircle2, Copy, RefreshCw, User, Package, Truck, ArrowLeft, UserCheck, Hash, Settings2, MessageSquare, Lock, Save, AlertTriangle, Phone, Mail, MapPin
} from 'lucide-react';
import { AdminLayout } from '../components/AdminLayout';
import { ProductPhotoInput } from '../components/ProductPhotoInput';
import {
  DualCurrencyPriceInput,
  MonetarySectionState,
  createMonetaryState,
  parseMonetaryNumber,
  parseValidRate,
  roundUsd,
  validateMonetarySection,
} from '../components/DualCurrencyPriceInput';
import { ShippingMethodManagerModal } from '../components/ShippingMethodManager';
import { ConfirmModal } from '../components/ConfirmModal';
import { orderApi, customerApi } from '../api';
import { AdminOrder, Customer, OrderProductItem, OrderStatus } from '../types';
import { useSettings } from '../context/SettingsContext';
import { useUnsavedChangesCheck } from '../context/NavigationGuardContext';
import { formatPhoneNumber } from '../utils/formatters';
import { broadcastLocalOrderEvent } from '../utils/realtime';

interface ProductOrderItem {
  id: string;
  existingOrderId?: string;
  originalPhoto?: string;
  productName: string;
  productUrl: string;
  productImage: string;
  quantity: number;
  shippingWeightKg: string;
  costSection: MonetarySectionState;
  sellingSection: MonetarySectionState;
  costShippingSection: MonetarySectionState;
  sellShippingSection: MonetarySectionState;
  discountSection: MonetarySectionState;
  ratesTouched: {
    cost: boolean;
    selling: boolean;
    costShipping: boolean;
    sellShipping: boolean;
    discount: boolean;
  };
}

interface CreatedOrderEntry {
  orderId: string;
  productName: string;
  isUpdated?: boolean;
}

const toDateInputValue = (val?: string): string => {
  if (!val) return '';
  const trimmed = val.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const timestamp = Date.parse(trimmed);
  if (!isNaN(timestamp)) {
    const d = new Date(timestamp);
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  return '';
};

const createEmptyFormData = () => ({
  customerId: '',
  customerName: '',
  phone: '',
  email: '',
  address: '',

  currency: 'USD',

  originCountry: '',
  destinationCountry: '',
  shippingMethod: '',
  trackingNumber: '',
  estimatedDelivery: '',
  approximateDeliveryDate: '',

  status: 'Purchased' as OrderStatus,
  customerNote: '',
  internalNote: '',
});

const createProductItem = (defaultRate: number): ProductOrderItem => ({
  id: `item-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
  productName: '',
  productUrl: '',
  productImage: '',
  quantity: 0,
  shippingWeightKg: '',
  costSection: createMonetaryState(0, 0, defaultRate, 'USD'),
  sellingSection: createMonetaryState(0, 0, defaultRate, 'USD'),
  costShippingSection: createMonetaryState(0, 0, defaultRate, 'USD'),
  sellShippingSection: createMonetaryState(0, 0, defaultRate, 'USD'),
  discountSection: createMonetaryState(0, 0, defaultRate, 'USD'),
  ratesTouched: { cost: false, selling: false, costShipping: false, sellShipping: false, discount: false },
});

const createProductItemsFromOrder = (ord: AdminOrder, defaultRate: number): ProductOrderItem[] => {
  const baseRate = ord.exchangeRate || defaultRate || 1500;
  if (Array.isArray(ord.items) && ord.items.length > 0) {
    return ord.items.map((it: OrderProductItem, idx: number) => ({
      id: `existing-${ord.orderId}-${idx}`,
      originalPhoto: it.productImage || '',
      productName: it.productName || '',
      productUrl: it.productUrl || '',
      productImage: it.productImage || '',
      quantity: it.quantity || 1,
      shippingWeightKg: it.shippingWeightKg && it.shippingWeightKg > 0 ? String(it.shippingWeightKg) : '',
      costSection: createMonetaryState(
        it.costPriceUsd ?? 0,
        it.costPriceIqd,
        it.costExchangeRate || baseRate,
        it.costSourceCurrency || 'USD'
      ),
      sellingSection: createMonetaryState(
        it.sellingPriceUsd ?? 0,
        it.sellingPriceIqd,
        it.sellingExchangeRate || baseRate,
        it.sellingSourceCurrency || 'USD'
      ),
      costShippingSection: createMonetaryState(
        it.costShippingFeeUsd ?? 0,
        it.costShippingFeeIqd,
        it.costShippingExchangeRate || baseRate,
        it.costShippingSourceCurrency || 'USD'
      ),
      sellShippingSection: createMonetaryState(
        it.sellShippingFeeUsd ?? it.shippingFee ?? 0,
        it.sellShippingFeeIqd ?? it.shippingFeeIqd,
        it.sellShippingExchangeRate || baseRate,
        it.sellShippingSourceCurrency || 'USD'
      ),
      discountSection: createMonetaryState(
        it.discountUsd ?? 0,
        it.discountIqd,
        it.discountExchangeRate || baseRate,
        it.discountSourceCurrency || 'USD'
      ),
      ratesTouched: { cost: true, selling: true, costShipping: true, sellShipping: true, discount: true },
    }));
  }

  return [
    {
      id: `existing-${ord.orderId}-0`,
      originalPhoto: ord.productImage || '',
      productName: ord.productName || '',
      productUrl: ord.productUrl || '',
      productImage: ord.productImage || '',
      quantity: ord.quantity || 1,
      shippingWeightKg: ord.shippingWeightKg && ord.shippingWeightKg > 0 ? String(ord.shippingWeightKg) : '',
      costSection: createMonetaryState(
        ord.costPriceUsd ?? 0,
        ord.costPriceIqd,
        ord.costExchangeRate || baseRate,
        ord.costSourceCurrency || 'USD'
      ),
      sellingSection: createMonetaryState(
        ord.sellingPriceUsd ?? ord.productPrice ?? 0,
        ord.sellingPriceIqd,
        ord.sellingExchangeRate || baseRate,
        ord.sellingSourceCurrency || 'USD'
      ),
      costShippingSection: createMonetaryState(
        ord.costShippingFeeUsd ?? 0,
        ord.costShippingFeeIqd,
        ord.costShippingExchangeRate || baseRate,
        ord.costShippingSourceCurrency || 'USD'
      ),
      sellShippingSection: createMonetaryState(
        ord.sellShippingFeeUsd ?? ord.shippingFee ?? 0,
        ord.sellShippingFeeIqd ?? ord.shippingFeeIqd,
        ord.sellShippingExchangeRate || ord.shippingExchangeRate || baseRate,
        ord.sellShippingSourceCurrency || ord.shippingSourceCurrency || 'USD'
      ),
      discountSection: createMonetaryState(
        ord.discountUsd ?? 0,
        ord.discountIqd,
        ord.discountExchangeRate || baseRate,
        ord.discountSourceCurrency || 'USD'
      ),
      ratesTouched: { cost: true, selling: true, costShipping: true, sellShipping: true, discount: true },
    },
  ];
};

const computeItemTotals = (item: ProductOrderItem) => {
  const qty = Number(item.quantity) || 0;
  const weightKg = parseMonetaryNumber(item.shippingWeightKg);
  const weightMult = weightKg > 0 ? weightKg : 1;

  const costUnitUsd = roundUsd(parseMonetaryNumber(item.costSection.usd));
  const costUnitIqd = Math.round(parseMonetaryNumber(item.costSection.iqd));
  const sellingUnitUsd = roundUsd(parseMonetaryNumber(item.sellingSection.usd));
  const sellingUnitIqd = Math.round(parseMonetaryNumber(item.sellingSection.iqd));

  const costShippingUnitUsd = roundUsd(parseMonetaryNumber(item.costShippingSection.usd));
  const costShippingUnitIqd = Math.round(parseMonetaryNumber(item.costShippingSection.iqd));
  const sellShippingUnitUsd = roundUsd(parseMonetaryNumber(item.sellShippingSection.usd));
  const sellShippingUnitIqd = Math.round(parseMonetaryNumber(item.sellShippingSection.iqd));

  const costShippingTotalUsd = roundUsd(weightMult * costShippingUnitUsd);
  const costShippingTotalIqd = Math.round(weightMult * costShippingUnitIqd);
  const shippingTotalUsd = roundUsd(weightMult * sellShippingUnitUsd);
  const shippingTotalIqd = Math.round(weightMult * sellShippingUnitIqd);

  const discountUsd = roundUsd(parseMonetaryNumber(item.discountSection.usd));
  const discountIqd = Math.round(parseMonetaryNumber(item.discountSection.iqd));

  const costTotalUsd = roundUsd(qty * costUnitUsd);
  const costTotalIqd = Math.round(qty * costUnitIqd);
  const sellingTotalUsd = roundUsd(qty * sellingUnitUsd);
  const sellingTotalIqd = Math.round(qty * sellingUnitIqd);

  const grossTotalUsd = roundUsd(sellingTotalUsd + shippingTotalUsd);
  const totalPriceUsd = Math.max(0, roundUsd(grossTotalUsd - discountUsd));
  const totalPriceIqd = Math.max(0, Math.round(sellingTotalIqd + shippingTotalIqd - discountIqd));

  const profitUsd = roundUsd(sellingTotalUsd + shippingTotalUsd - costTotalUsd - costShippingTotalUsd - discountUsd);
  const profitIqd = Math.round(sellingTotalIqd + shippingTotalIqd - costTotalIqd - costShippingTotalIqd - discountIqd);

  return {
    qty,
    weightKg,
    costUnitUsd,
    costUnitIqd,
    sellingUnitUsd,
    sellingUnitIqd,
    costShippingUnitUsd,
    costShippingUnitIqd,
    sellShippingUnitUsd,
    sellShippingUnitIqd,
    costShippingTotalUsd,
    costShippingTotalIqd,
    shippingTotalUsd,
    shippingTotalIqd,
    discountUsd,
    discountIqd,
    costTotalUsd,
    costTotalIqd,
    sellingTotalUsd,
    sellingTotalIqd,
    grossTotalUsd,
    totalPriceUsd,
    totalPriceIqd,
    profitUsd,
    profitIqd,
  };
};

export const AdminAddOrder: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { orderId: editOrderIdParam } = useParams<{ orderId?: string }>();
  const isEditMode = Boolean(editOrderIdParam);
  const urlCustomerId = !isEditMode ? (searchParams.get('customerId') || '').trim() : '';
  const isCustomerContext = Boolean(urlCustomerId);
  const { usdToIqdRate, shippingMethods, refreshShippingMethods } = useSettings();

  const [customers, setCustomers] = useState<Customer[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [lockedCustomer, setLockedCustomer] = useState<Customer | null>(null);
  const [loadingLockedCustomer, setLoadingLockedCustomer] = useState<boolean>(isCustomerContext);
  const [lockedCustomerError, setLockedCustomerError] = useState<string>('');
  const [manageShippingOpen, setManageShippingOpen] = useState(false);
  const [pendingRemoveProduct, setPendingRemoveProduct] = useState<{ id: string; index: number; name: string } | null>(null);

  const [loadingOrder, setLoadingOrder] = useState<boolean>(isEditMode);
  const [loadOrderError, setLoadOrderError] = useState<string>('');
  const [editingOrderMeta, setEditingOrderMeta] = useState<{ _id?: string; orderId: string; createdAt?: string } | null>(null);
  const [originalOrderPhone, setOriginalOrderPhone] = useState<string>('');
  const [editInitialSnapshot, setEditInitialSnapshot] = useState<string>('');

  const [submitting, setSubmitting] = useState(false);
  const [createdResult, setCreatedResult] = useState<{
    orders: CreatedOrderEntry[];
    customerName: string;
  } | null>(null);
  const [photoProcessingMap, setPhotoProcessingMap] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  const [formData, setFormData] = useState(createEmptyFormData);

  // One or more product items sharing the same customer & shipping/status details
  const [productItems, setProductItems] = useState<ProductOrderItem[]>(() => [
    createProductItem(usdToIqdRate),
  ]);
  const [lastAddedItemId, setLastAddedItemId] = useState<string | null>(null);
  const itemRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const hydrateFromOrder = useCallback((ord: AdminOrder) => {
    const nextFormData = {
      customerId: ord.customerId || '',
      customerName: ord.customerName || '',
      phone: formatPhoneNumber(ord.phone || ''),
      email: ord.email || '',
      address: ord.address || '',
      currency: ord.currency || 'USD',
      originCountry: ord.originCountry || '',
      destinationCountry: ord.destinationCountry || '',
      shippingMethod: ord.shippingMethod || '',
      trackingNumber: ord.trackingNumber || '',
      estimatedDelivery: toDateInputValue(ord.estimatedDelivery),
      approximateDeliveryDate: toDateInputValue(ord.approximateDeliveryDate),
      status: (ord.status || 'Purchased') as OrderStatus,
      customerNote: ord.customerNote || '',
      internalNote: ord.internalNote ?? ord.notes ?? '',
    };
    const nextItems = createProductItemsFromOrder(ord, usdToIqdRate);
    setFormData(nextFormData);
    setProductItems(nextItems);
    setSelectedCustomerId((ord.customerId || '').trim());
    setEditingOrderMeta({ _id: ord._id, orderId: ord.orderId, createdAt: ord.createdAt });
    setOriginalOrderPhone(ord.phone || '');
    setEditInitialSnapshot(JSON.stringify({ formData: nextFormData, productItems: nextItems }));
  }, [usdToIqdRate]);

  // Load existing order when in Edit Mode, or reset form when switching to Add Mode
  useEffect(() => {
    setCreatedResult(null);
    setErrorMsg('');
    setPhotoProcessingMap({});

    if (!editOrderIdParam) {
      setLoadingOrder(false);
      setLoadOrderError('');
      setEditingOrderMeta(null);
      setOriginalOrderPhone('');
      setEditInitialSnapshot('');
      setSelectedCustomerId('');
      setFormData(createEmptyFormData());
      setProductItems([createProductItem(usdToIqdRate)]);
      return;
    }

    let cancelled = false;
    const navState = location.state as { order?: AdminOrder } | null;
    const passedOrder = navState?.order && navState.order.orderId === editOrderIdParam ? navState.order : null;

    if (passedOrder && !passedOrder.productImageOmitted) {
      hydrateFromOrder(passedOrder);
    }

    setLoadingOrder(true);
    setLoadOrderError('');
    orderApi
      .getOrder(editOrderIdParam)
      .then((fullOrder) => {
        if (cancelled) return;
        hydrateFromOrder(fullOrder);
        setLoadOrderError('');
      })
      .catch((err: any) => {
        if (cancelled) return;
        // The list copy leaves uploaded photos out (productImageOmitted). Editing from it would save
        // the order without its photo (removePhoto), so saving stays blocked until the full order loads.
        if (passedOrder && !passedOrder.productImageOmitted) {
          hydrateFromOrder(passedOrder);
          setLoadOrderError('');
        } else {
          setLoadOrderError(err?.message || `Could not load order ${editOrderIdParam}.`);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingOrder(false);
      });

    return () => {
      cancelled = true;
    };
  }, [editOrderIdParam]);

  // Smoothly scroll down to a newly added product section right after it renders
  useEffect(() => {
    if (!lastAddedItemId) return;
    const rafId = window.requestAnimationFrame(() => {
      const el = itemRefs.current[lastAddedItemId];
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      setLastAddedItemId(null);
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [lastAddedItemId, productItems]);

  // If the site's default rate arrives asynchronously after initial mount, adopt it ONLY for untouched empty sections
  useEffect(() => {
    if (!(usdToIqdRate > 0)) return;
    setProductItems(prev =>
      prev.map(item => ({
        ...item,
        costSection:
          !item.ratesTouched.cost && !item.costSection.usd && !item.costSection.iqd
            ? { ...item.costSection, exchangeRate: String(usdToIqdRate) }
            : item.costSection,
        sellingSection:
          !item.ratesTouched.selling && !item.sellingSection.usd && !item.sellingSection.iqd
            ? { ...item.sellingSection, exchangeRate: String(usdToIqdRate) }
            : item.sellingSection,
        costShippingSection:
          !item.ratesTouched.costShipping && !item.costShippingSection.usd && !item.costShippingSection.iqd
            ? { ...item.costShippingSection, exchangeRate: String(usdToIqdRate) }
            : item.costShippingSection,
        sellShippingSection:
          !item.ratesTouched.sellShipping && !item.sellShippingSection.usd && !item.sellShippingSection.iqd
            ? { ...item.sellShippingSection, exchangeRate: String(usdToIqdRate) }
            : item.sellShippingSection,
        discountSection:
          !item.ratesTouched.discount && !item.discountSection.usd && !item.discountSection.iqd
            ? { ...item.discountSection, exchangeRate: String(usdToIqdRate) }
            : item.discountSection,
      }))
    );
  }, [usdToIqdRate]);

  const anyPhotoProcessing = Object.values(photoProcessingMap).some(Boolean);

  const hasAnyProductInput = productItems.some(
    item =>
      item.productName ||
      item.productUrl ||
      item.shippingWeightKg ||
      item.costSection.usd ||
      item.sellingSection.usd ||
      item.costShippingSection.usd ||
      item.sellShippingSection.usd ||
      item.discountSection.usd
  );

  const [redirectingAfterCreate, setRedirectingAfterCreate] = useState(false);
  const currentEditSnapshot = isEditMode ? JSON.stringify({ formData, productItems }) : '';
  const hasUnsavedChanges = redirectingAfterCreate
    ? false
    : isEditMode
      ? !createdResult && !loadingOrder && !!editInitialSnapshot && currentEditSnapshot !== editInitialSnapshot
      : isCustomerContext
        ? !createdResult && !!(formData.customerNote || formData.internalNote || hasAnyProductInput)
        : !createdResult &&
          !!(
            formData.customerName ||
            formData.phone ||
            formData.address ||
            formData.customerNote ||
            formData.internalNote ||
            hasAnyProductInput
          );

  // Unsaved typed data (used if the admin session expires while filling in the form)
  useUnsavedChangesCheck(hasUnsavedChanges);
  // Blocks a second submit before React re-renders the disabled button (double click)
  const submittingRef = useRef(false);
  // One base id per form submission: each product item gets `${base}-${idx}` so retries never duplicate
  const newRequestId = () => `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const requestIdRef = useRef(newRequestId());

  useEffect(() => {
    const fetchData = async () => {
      try {
        const [custs] = await Promise.all([
          customerApi.getCustomers(),
          refreshShippingMethods().catch(() => []),
        ]);
        setCustomers(custs);
      } catch (err) {
        console.error('Failed to load initial order data:', err);
      }
    };
    fetchData();
  }, [refreshShippingMethods]);

  // Customer-specific context: retrieve & validate the exact customer directly from the database
  // Preserves context across page reloads because customerId stays in the URL query string.
  useEffect(() => {
    let cancelled = false;
    if (!isCustomerContext || !urlCustomerId) {
      setLockedCustomer(null);
      setLoadingLockedCustomer(false);
      setLockedCustomerError('');
      return;
    }

    setLoadingLockedCustomer(true);
    setLockedCustomerError('');
    setLockedCustomer(null);

    customerApi
      .getCustomerById(urlCustomerId)
      .then((cust) => {
        if (cancelled) return;
        setLockedCustomer(cust);
        setSelectedCustomerId(cust.customerId);
        setFormData((prev) => ({
          ...prev,
          customerId: cust.customerId,
          customerName: cust.name || '',
          phone: formatPhoneNumber(cust.phone || ''),
          email: cust.email || '',
          address: cust.address || '',
        }));
      })
      .catch((err: any) => {
        if (cancelled) return;
        setLockedCustomer(null);
        setSelectedCustomerId('');
        setLockedCustomerError(
          err?.message || `Customer ID "${urlCustomerId}" was not found or has been deleted.`
        );
      })
      .finally(() => {
        if (!cancelled) setLoadingLockedCustomer(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isCustomerContext, urlCustomerId]);

  const backToOrdersUrl =
    isCustomerContext && lockedCustomer
      ? `/admin/orders?customerId=${encodeURIComponent(lockedCustomer.customerId)}`
      : '/admin/orders';

  const handleSelectCustomer = (e: React.ChangeEvent<HTMLSelectElement>) => {
    if (isCustomerContext) return; // Never allow accidental reassignment in customer-specific mode
    const custId = e.target.value;
    setSelectedCustomerId(custId);
    if (!custId) {
      if (isEditMode) {
        setFormData(prev => ({ ...prev, customerId: '' }));
      } else {
        setFormData(prev => ({
          ...prev,
          customerId: '',
          customerName: '',
          phone: '',
          email: '',
          address: '',
        }));
      }
      return;
    }

    const selectedCust = customers.find(
      c => (c.customerId || '').toUpperCase() === custId.toUpperCase() || c._id === custId
    );
    if (selectedCust) {
      setFormData(prev => ({
        ...prev,
        customerId: selectedCust.customerId || custId,
        customerName: selectedCust.name || '',
        phone: formatPhoneNumber(selectedCust.phone || ''),
        email: selectedCust.email || '',
        address: selectedCust.address || '',
      }));
    }
  };

  const updateProductItem = (itemId: string, updater: (item: ProductOrderItem) => ProductOrderItem) => {
    setProductItems(prev => prev.map(item => (item.id === itemId ? updater(item) : item)));
  };

  const handleAddProductItem = () => {
    const newItem = createProductItem(usdToIqdRate);
    setProductItems(prev => [...prev, newItem]);
    setLastAddedItemId(newItem.id);
  };

  const handleRemoveProductItem = (itemId: string) => {
    setProductItems(prev => (prev.length > 1 ? prev.filter(item => item.id !== itemId) : prev));
    setPhotoProcessingMap(prev => {
      const next = { ...prev };
      delete next[itemId];
      return next;
    });
  };

  // Combined totals across all product items (shown when > 1 product)
  const itemCalculations = productItems.map(computeItemTotals);
  const combinedTotals = itemCalculations.reduce(
    (acc, cur) => ({
      qty: acc.qty + cur.qty,
      costUsd: roundUsd(acc.costUsd + cur.costTotalUsd),
      costIqd: acc.costIqd + cur.costTotalIqd,
      sellingUsd: roundUsd(acc.sellingUsd + cur.sellingTotalUsd),
      sellingIqd: acc.sellingIqd + cur.sellingTotalIqd,
      shippingUsd: roundUsd(acc.shippingUsd + cur.shippingTotalUsd),
      shippingIqd: acc.shippingIqd + cur.shippingTotalIqd,
      discountUsd: roundUsd(acc.discountUsd + cur.discountUsd),
      discountIqd: acc.discountIqd + cur.discountIqd,
      totalUsd: roundUsd(acc.totalUsd + cur.totalPriceUsd),
      totalIqd: acc.totalIqd + cur.totalPriceIqd,
      profitUsd: roundUsd(acc.profitUsd + cur.profitUsd),
      profitIqd: acc.profitIqd + cur.profitIqd,
    }),
    {
      qty: 0,
      costUsd: 0,
      costIqd: 0,
      sellingUsd: 0,
      sellingIqd: 0,
      shippingUsd: 0,
      shippingIqd: 0,
      discountUsd: 0,
      discountIqd: 0,
      totalUsd: 0,
      totalIqd: 0,
      profitUsd: 0,
      profitIqd: 0,
    }
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;
    setErrorMsg('');

    if (isEditMode && (loadingOrder || !!loadOrderError)) {
      setErrorMsg('Please wait until the original order finishes loading before saving.');
      return;
    }

    if (anyPhotoProcessing) {
      setErrorMsg('A product photo is still being prepared. Please wait a moment and save again.');
      return;
    }

    if (!formData.customerName.trim() || !formData.phone.trim() || !formData.address.trim()) {
      setErrorMsg('Please enter all required customer details (Name, Phone, Address).');
      return;
    }

    if (isEditMode) {
      const phoneDigits = formData.phone.replace(/\D/g, '');
      const origDigits = originalOrderPhone.replace(/\D/g, '');
      if (phoneDigits !== origDigits && (phoneDigits.length < 10 || phoneDigits.length > 15)) {
        setErrorMsg('Phone number must be a full phone number (at least 10-11 digits, e.g. 0770 156 6233).');
        return;
      }
    }

    const multi = productItems.length > 1;
    for (let idx = 0; idx < productItems.length; idx++) {
      const item = productItems[idx];
      const prefix = multi ? `Product #${idx + 1}: ` : '';
      const calc = itemCalculations[idx];

      if (!item.productName.trim()) {
        setErrorMsg(`${prefix}Please enter a Product Name.`);
        return;
      }
      if (Number(item.quantity) <= 0) {
        setErrorMsg(`${prefix}Please enter a valid Quantity (must be greater than 0).`);
        return;
      }

      const costErr = validateMonetarySection(`${prefix}Product Cost Price`, item.costSection, false);
      if (costErr) {
        setErrorMsg(costErr);
        return;
      }
      const sellingErr = validateMonetarySection(`${prefix}Product Selling Price`, item.sellingSection, true);
      if (sellingErr) {
        setErrorMsg(sellingErr);
        return;
      }
      // Historical orders in Edit Mode preserve any existing shipping/discount values;
      // new orders no longer collect or require separate shipping fee or discount fields.
      if (isEditMode && calc.discountUsd > calc.grossTotalUsd + 0.01) {
        setErrorMsg(`${prefix}Discount cannot exceed the order total.`);
        return;
      }
    }

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const serializedItems: OrderProductItem[] = productItems.map((item, idx) => {
        const calc = itemCalculations[idx];
        const costRate = parseValidRate(item.costSection.exchangeRate) || usdToIqdRate;
        const sellingRate = parseValidRate(item.sellingSection.exchangeRate) || usdToIqdRate;
        // Preserve existing historical shipping/discount values when editing historical orders;
        // for new orders, always set separate shipping fee and discount to 0 (shipping is entered as a regular product line item).
        const preserveLegacy = isEditMode;
        const costShippingRate = preserveLegacy ? (parseValidRate(item.costShippingSection.exchangeRate) || usdToIqdRate) : sellingRate;
        const sellShippingRate = preserveLegacy ? (parseValidRate(item.sellShippingSection.exchangeRate) || usdToIqdRate) : sellingRate;
        const discountRate = preserveLegacy ? (parseValidRate(item.discountSection.exchangeRate) || usdToIqdRate) : sellingRate;

        return {
          productName: item.productName.trim(),
          productUrl: item.productUrl.trim(),
          productImage: item.productImage?.trim() || '',
          quantity: calc.qty,
          shippingWeightKg: preserveLegacy ? calc.weightKg : 0,
          costPriceUsd: calc.costUnitUsd,
          costPriceIqd: calc.costUnitIqd,
          costExchangeRate: costRate,
          costSourceCurrency: item.costSection.sourceCurrency,
          sellingPriceUsd: calc.sellingUnitUsd,
          sellingPriceIqd: calc.sellingUnitIqd,
          sellingExchangeRate: sellingRate,
          sellingSourceCurrency: item.sellingSection.sourceCurrency,
          costShippingFeeUsd: preserveLegacy ? calc.costShippingUnitUsd : 0,
          costShippingFeeIqd: preserveLegacy ? calc.costShippingUnitIqd : 0,
          costShippingExchangeRate: costShippingRate,
          costShippingSourceCurrency: preserveLegacy ? item.costShippingSection.sourceCurrency : 'USD',
          sellShippingFeeUsd: preserveLegacy ? calc.sellShippingUnitUsd : 0,
          sellShippingFeeIqd: preserveLegacy ? calc.sellShippingUnitIqd : 0,
          sellShippingExchangeRate: sellShippingRate,
          sellShippingSourceCurrency: preserveLegacy ? item.sellShippingSection.sourceCurrency : 'USD',
          shippingFee: preserveLegacy ? calc.shippingTotalUsd : 0,
          shippingFeeIqd: preserveLegacy ? calc.shippingTotalIqd : 0,
          discountUsd: preserveLegacy ? calc.discountUsd : 0,
          discountIqd: preserveLegacy ? calc.discountIqd : 0,
          discountExchangeRate: discountRate,
          discountSourceCurrency: preserveLegacy ? item.discountSection.sourceCurrency : 'USD',
          totalPrice: preserveLegacy ? calc.totalPriceUsd : calc.sellingTotalUsd,
          totalPriceIqd: preserveLegacy ? calc.totalPriceIqd : calc.sellingTotalIqd,
        };
      });

      if (isCustomerContext && !lockedCustomer) {
        setErrorMsg(lockedCustomerError || 'Selected customer could not be validated. Please return to Customers and try again.');
        return;
      }

      const firstItem = serializedItems[0];
      const payload: Record<string, any> = {
        customerId: isCustomerContext && lockedCustomer ? lockedCustomer.customerId : (selectedCustomerId || formData.customerId || ''),
        customerName: isCustomerContext && lockedCustomer ? lockedCustomer.name : formData.customerName,
        phone: isCustomerContext && lockedCustomer ? formatPhoneNumber(lockedCustomer.phone || '') : formData.phone,
        email: isCustomerContext && lockedCustomer ? (lockedCustomer.email || '') : formData.email,
        address: isCustomerContext && lockedCustomer ? (lockedCustomer.address || '') : formData.address,
        items: serializedItems,
        productName: serializedItems.map((it) => it.productName).join(', '),
        productUrl: serializedItems.find((it) => it.productUrl)?.productUrl || '',
        productImage: serializedItems.find((it) => it.productImage)?.productImage || '',
        quantity: combinedTotals.qty,
        productPrice: firstItem.sellingPriceUsd,
        shippingWeightKg: serializedItems.reduce((s, it) => s + (it.shippingWeightKg || 0), 0),
        shippingFee: combinedTotals.shippingUsd,
        shippingFeeIqd: combinedTotals.shippingIqd,
        shippingExchangeRate: firstItem.sellShippingExchangeRate,
        shippingSourceCurrency: firstItem.sellShippingSourceCurrency,
        costShippingFeeUsd: firstItem.costShippingFeeUsd,
        costShippingFeeIqd: firstItem.costShippingFeeIqd,
        costShippingExchangeRate: firstItem.costShippingExchangeRate,
        costShippingSourceCurrency: firstItem.costShippingSourceCurrency,
        sellShippingFeeUsd: firstItem.sellShippingFeeUsd,
        sellShippingFeeIqd: firstItem.sellShippingFeeIqd,
        sellShippingExchangeRate: firstItem.sellShippingExchangeRate,
        sellShippingSourceCurrency: firstItem.sellShippingSourceCurrency,
        totalPrice: combinedTotals.totalUsd,
        totalPriceIqd: combinedTotals.totalIqd,
        currency: 'USD',
        costPriceUsd: firstItem.costPriceUsd,
        costPriceIqd: firstItem.costPriceIqd,
        costExchangeRate: firstItem.costExchangeRate,
        costFullAmount: true,
        costSourceCurrency: firstItem.costSourceCurrency,
        sellingPriceUsd: firstItem.sellingPriceUsd,
        sellingPriceIqd: firstItem.sellingPriceIqd,
        sellingExchangeRate: firstItem.sellingExchangeRate,
        sellingFullAmount: true,
        sellingSourceCurrency: firstItem.sellingSourceCurrency,
        discountUsd: combinedTotals.discountUsd,
        discountIqd: combinedTotals.discountIqd,
        discountExchangeRate: firstItem.discountExchangeRate,
        discountFullAmount: true,
        discountSourceCurrency: firstItem.discountSourceCurrency,
        originCountry: formData.originCountry.trim(),
        destinationCountry: formData.destinationCountry.trim(),
        shippingMethod: formData.shippingMethod.trim(),
        trackingNumber: formData.trackingNumber,
        estimatedDelivery: formData.estimatedDelivery.trim(),
        approximateDeliveryDate: formData.approximateDeliveryDate,
        status: formData.status,
        customerNote: formData.customerNote.trim(),
        internalNote: formData.internalNote.trim(),
        notes: formData.internalNote.trim(),
        exchangeRate: firstItem.sellingExchangeRate || usdToIqdRate,
      };

      const isUpdatingExistingOrder =
        isEditMode ||
        /^\/admin\/orders\/.+\/edit\/?$/i.test(location.pathname) ||
        Boolean(editingOrderMeta?.orderId);

      if (isUpdatingExistingOrder) {
        const targetOrderId = (editingOrderMeta?.orderId || editOrderIdParam || '').trim();
        if (!targetOrderId) {
          setErrorMsg('Cannot update order: original Order ID is missing.');
          return;
        }
        if (!payload.productImage) {
          payload.removePhoto = true;
        }
        // Never allow immutable identity fields or create-only keys on an update payload
        delete payload._id;
        delete payload.orderId;
        delete payload.createdAt;
        delete payload.updatedAt;
        delete payload.statusHistory;
        delete payload.clientRequestId;
        payload.statusEventId = requestIdRef.current;

        const updatedOrder = await orderApi.updateOrder(targetOrderId, payload as any);
        const canonicalOrderId = updatedOrder?.orderId || targetOrderId;
        requestIdRef.current = newRequestId();
        broadcastLocalOrderEvent({
          type: 'ORDER_UPDATED',
          orderId: canonicalOrderId,
          status: updatedOrder?.status || formData.status,
        });
        navigate('/admin/orders', { state: { updatedOrderId: canonicalOrderId } });
        return;
      }

      payload.clientRequestId = requestIdRef.current;
      const res = await orderApi.createOrder(payload as any);
      requestIdRef.current = newRequestId();
      broadcastLocalOrderEvent({
        type: 'ORDER_CREATED',
        orderId: res.orderId,
        status: res.order?.status || formData.status,
      });

      if (isCustomerContext && lockedCustomer) {
        const canonicalCustId = (res.order?.customerId || lockedCustomer.customerId || '').trim();
        setRedirectingAfterCreate(true);
        navigate(`/admin/orders?customerId=${encodeURIComponent(canonicalCustId)}`, {
          replace: true,
          state: {
            createdOrderId: res.orderId,
            updatedOrderId: res.orderId,
            createdCustomerName: lockedCustomer.name,
          },
        });
        return;
      }

      setCreatedResult({
        orders: [
          {
            orderId: res.orderId,
            productName: serializedItems.map((it) => it.productName).join(', '),
          },
        ],
        customerName: formData.customerName,
      });
    } catch (err: any) {
      setErrorMsg(err.message || (isEditMode ? 'Failed to save order updates.' : 'Failed to create order.'));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const copyText = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(key);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const resetForAnotherOrder = () => {
    setCreatedResult(null);
    setFormData(prev => ({
      ...prev,
      customerNote: '',
      internalNote: '',
    }));
    setProductItems([createProductItem(usdToIqdRate)]);
    setPhotoProcessingMap({});
  };

  return (
    <AdminLayout title={isEditMode ? 'Edit Order' : 'Add New Order'}>
      <div className="max-w-4xl mx-auto space-y-6">
        
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-3 flex-wrap">
              <h2 className="text-xl font-bold text-slate-800">
                {isEditMode ? 'Edit Customer Order' : 'Create New Customer Order'}
              </h2>
              <span data-testid="order-id-note" className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-amber-50 text-[#711612] border border-[#D4AF37]/50 text-xs font-bold shadow-sm font-mono">
                <Hash className="w-3.5 h-3.5 text-[#D4AF37]" />
                <span>{isEditMode ? `Order ID: ${editOrderIdParam}` : 'Order ID: assigned when saved'}</span>
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              {isEditMode
                ? 'Update customer, product, pricing, shipping, or click the + icon to add another product for this customer.'
                : 'The unique Order ID is assigned when you save the order and is shown here right after.'}
            </p>
          </div>
          <button
            onClick={() => navigate(backToOrdersUrl)}
            className="px-3.5 py-2 rounded-md bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-semibold flex items-center gap-1.5 transition self-start sm:self-auto"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{isCustomerContext && lockedCustomer ? `Back to ${lockedCustomer.name}'s Orders` : 'Back to Orders'}</span>
          </button>
        </div>

        {/* Loading state for Customer-Specific Context */}
        {isCustomerContext && loadingLockedCustomer && (
          <div className="bg-white rounded-lg border border-slate-200 shadow-sm p-10 flex flex-col items-center justify-center gap-3 text-slate-500">
            <RefreshCw className="w-6 h-6 animate-spin text-[#711612]" />
            <span className="text-sm font-semibold">Loading customer {urlCustomerId} from database...</span>
          </div>
        )}

        {/* Graceful error state for Invalid or Deleted Customer ID */}
        {isCustomerContext && !loadingLockedCustomer && lockedCustomerError && (
          <div role="alert" className="bg-red-50 border border-red-300 rounded-xl p-6 text-red-900 space-y-4 shadow-sm">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-6 h-6 text-red-600 flex-shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-bold text-red-900">Invalid or Deleted Customer</h3>
                <p className="text-xs sm:text-sm text-red-800 mt-1">{lockedCustomerError}</p>
                <p className="text-xs text-red-700 mt-1">
                  Order creation is blocked to prevent assigning an order to the wrong customer.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => navigate('/admin/customers')}
                className="px-4 py-2 bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold rounded-lg shadow-sm"
              >
                Back to Customers
              </button>
              <button
                type="button"
                onClick={() => navigate('/admin/add-order', { replace: true })}
                className="px-4 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 text-xs font-bold rounded-lg"
              >
                Open Global Add Order
              </button>
            </div>
          </div>
        )}

        {/* Loading state in Edit Mode */}
        {isEditMode && loadingOrder && (
          <div className="bg-white rounded-lg border border-slate-200 shadow-sm p-10 flex flex-col items-center justify-center gap-3 text-slate-500">
            <RefreshCw className="w-6 h-6 animate-spin text-[#711612]" />
            <span className="text-sm font-semibold">Loading order {editOrderIdParam}...</span>
          </div>
        )}

        {/* Load error in Edit Mode */}
        {isEditMode && !loadingOrder && loadOrderError && (
          <div data-testid="edit-order-load-failed" role="alert" className="bg-red-50 border border-red-300 rounded-lg p-6 text-red-800 space-y-3">
            <p className="text-sm font-bold">{loadOrderError}</p>
            <p className="text-xs">The order (and its photo) must load completely before it can be edited, so nothing is lost.</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 bg-white border border-red-300 text-red-800 text-xs font-bold rounded-md"
              >
                Retry
              </button>
              <button
                type="button"
                onClick={() => navigate('/admin/orders')}
                className="px-4 py-2 bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold rounded-md"
              >
                Back to Orders
              </button>
            </div>
          </div>
        )}

        {/* Success Banner */}
        {createdResult && (
          <div className="bg-emerald-50 border-2 border-emerald-400 rounded-lg p-6 text-emerald-900 shadow-md animate-fade-in space-y-4">
            <div className="flex items-start gap-4">
              <div className="p-3 bg-emerald-500 text-white rounded-full">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <div className="flex-1 space-y-3">
                <div>
                  <h3 className="text-lg font-bold text-emerald-800">
                    {isEditMode
                      ? 'Order updated & new product order(s) created successfully.'
                      : createdResult.orders.length > 1
                        ? `${createdResult.orders.length} Orders created successfully.`
                        : 'Order created successfully.'}
                  </h3>
                  <p className="text-xs text-emerald-700 mt-0.5">
                    {createdResult.orders.length > 1 ? 'Orders' : 'Order'} saved for{' '}
                    <span className="font-semibold">{createdResult.customerName}</span>. Share the ID
                    {createdResult.orders.length > 1 ? 's' : ''} with the customer to allow order tracking.
                  </p>
                </div>

                {/* Generated / Updated Order ID Card(s) */}
                <div className="space-y-2.5">
                  {createdResult.orders.map((entry, idx) => (
                    <div
                      key={entry.orderId}
                      className="p-4 bg-white rounded-md border border-emerald-300 flex flex-wrap items-center justify-between gap-3 shadow-sm"
                    >
                      <div>
                        <span className="text-[10px] uppercase tracking-wider text-slate-400 font-bold block">
                          {entry.isUpdated
                            ? `Updated Order — ${entry.productName}`
                            : createdResult.orders.length > 1
                              ? `New Product #${idx + 1} — ${entry.productName}`
                              : 'Generated Unique Order ID'}
                        </span>
                        <span className="text-2xl font-mono font-extrabold text-[#711612] tracking-wider">
                          {entry.orderId}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => copyText(entry.orderId, entry.orderId)}
                        className="px-4 py-2 bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold rounded-md shadow flex items-center gap-1.5 transition"
                      >
                        <Copy className="w-4 h-4" />
                        <span>{copiedId === entry.orderId ? 'Copied!' : 'Copy Order ID'}</span>
                      </button>
                    </div>
                  ))}
                </div>

                {createdResult.orders.length > 1 && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() =>
                        copyText(
                          createdResult.orders.map(o => `${o.orderId} (${o.productName})`).join('\n'),
                          'ALL'
                        )
                      }
                      className="px-3.5 py-1.5 bg-white border border-emerald-300 hover:bg-emerald-100 text-emerald-800 text-xs font-bold rounded-md flex items-center gap-1.5 transition"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>{copiedId === 'ALL' ? 'Copied All!' : 'Copy All Order IDs'}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-2">
              {!isEditMode && (
                <button
                  onClick={resetForAnotherOrder}
                  className="px-4 py-2 text-xs font-bold text-emerald-700 hover:bg-emerald-100 rounded-md"
                >
                  Create Another Order
                </button>
              )}
              <button
                onClick={() =>
                  navigate('/admin/orders', {
                    state: editOrderIdParam ? { updatedOrderId: editOrderIdParam } : null,
                  })
                }
                className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-md shadow"
              >
                Go to Orders Management
              </button>
            </div>
          </div>
        )}

        {/* Create / Edit Order Form */}
        {!createdResult && !loadingOrder && !loadOrderError && (!isCustomerContext || (!loadingLockedCustomer && !lockedCustomerError && !!lockedCustomer)) && (
          <form onSubmit={handleSubmit} autoComplete="off" className="bg-white rounded-lg border border-slate-200 shadow-sm overflow-hidden divide-y divide-slate-200">
            
            {errorMsg && (
              <div className="p-4 bg-red-50 text-red-700 text-xs font-semibold">
                {errorMsg}
              </div>
            )}

            {/* 1. CUSTOMER INFORMATION */}
            <div className="p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-[#711612] font-bold text-sm">
                  <User className="w-4 h-4" />
                  <span>CUSTOMER INFORMATION</span>
                </div>
                <div className="text-xs text-slate-500 flex items-center gap-1">
                  {isCustomerContext && lockedCustomer ? (
                    <>
                      <Lock className="w-3.5 h-3.5 text-[#711612]" />
                      <span className="font-semibold text-[#711612]">Locked to selected customer profile</span>
                    </>
                  ) : (
                    <>
                      <UserCheck className="w-3.5 h-3.5 text-[#711612]" />
                      <span>Select existing customer or enter details manually</span>
                    </>
                  )}
                </div>
              </div>

              {isCustomerContext && lockedCustomer ? (
                /* Customer-Specific Profile Banner (Auto-selected & verified from DB) */
                <div className="bg-amber-50/80 p-4 rounded-xl border border-[#D4AF37]/50 space-y-3 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-lg bg-[#711612] text-[#D4AF37] flex items-center justify-center font-bold text-sm flex-shrink-0">
                        {lockedCustomer.name.charAt(0).toUpperCase()}
                      </div>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-extrabold text-slate-900">{lockedCustomer.name}</span>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-[#D4AF37]/50 text-[#711612] text-xs font-mono font-bold">
                            <Hash className="w-3 h-3 text-[#D4AF37]" />
                            {lockedCustomer.customerId}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Customer details pre-filled from profile — you can immediately add products below.
                        </p>
                      </div>
                    </div>
                    {typeof lockedCustomer.totalOrders === 'number' && (
                      <span className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-xs font-mono font-bold text-slate-700">
                        {lockedCustomer.totalOrders} Existing {lockedCustomer.totalOrders === 1 ? 'Order' : 'Orders'}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-[#D4AF37]/30 text-xs">
                    <div className="flex items-center gap-2 bg-white/80 px-3 py-2 rounded-lg border border-slate-200/80">
                      <Phone className="w-3.5 h-3.5 text-[#711612] flex-shrink-0" />
                      <div className="min-w-0">
                        <span className="text-[10px] uppercase font-bold text-slate-400 block">Phone</span>
                        <span className="font-mono font-bold text-slate-800 block truncate">
                          {formatPhoneNumber(lockedCustomer.phone)}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 bg-white/80 px-3 py-2 rounded-lg border border-slate-200/80">
                      <Mail className="w-3.5 h-3.5 text-[#711612] flex-shrink-0" />
                      <div className="min-w-0">
                        <span className="text-[10px] uppercase font-bold text-slate-400 block">Email</span>
                        <span className="font-semibold text-slate-800 block truncate">
                          {lockedCustomer.email || 'Not provided'}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 bg-white/80 px-3 py-2 rounded-lg border border-slate-200/80">
                      <MapPin className="w-3.5 h-3.5 text-[#711612] flex-shrink-0" />
                      <div className="min-w-0">
                        <span className="text-[10px] uppercase font-bold text-slate-400 block">Address</span>
                        <span className="font-semibold text-slate-800 block truncate">
                          {lockedCustomer.address || 'Not provided'}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                /* Global Add Order: Existing Manual Customer Dropdown Selection */
                <div className="bg-amber-50/70 p-3.5 rounded-xl border border-[#D4AF37]/40 space-y-1.5">
                  <label className="block text-xs font-bold text-[#711612] uppercase tracking-wider">
                    Select Customer from Directory
                  </label>
                  <select
                    value={selectedCustomerId}
                    onChange={handleSelectCustomer}
                    className="w-full text-sm border border-slate-300 rounded-lg py-2 px-3 focus:border-[#711612] focus:ring-2 focus:ring-[#711612]/20 bg-white font-medium text-slate-800 shadow-sm"
                  >
                    <option value="">Select Customer</option>
                    {customers.map(c => (
                      <option key={c._id || c.customerId} value={c.customerId || c._id}>
                        {c.name} ({c.customerId}) - {formatPhoneNumber(c.phone)}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Customer Name *</label>
                  <input
                    type="text"
                    required
                    disabled={!isEditMode && !!selectedCustomerId}
                    value={formData.customerName}
                    onChange={e => setFormData({ ...formData, customerName: e.target.value })}
                    placeholder=""
                    className={`w-full text-sm border rounded-md py-2 px-3 focus:border-[#711612] shadow-sm ${
                      !isEditMode && selectedCustomerId ? 'bg-slate-100 text-slate-700 font-semibold cursor-not-allowed border-slate-300' : 'bg-white border-slate-300'
                    }`}
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Phone Number *</label>
                  <input
                    type="text"
                    required
                    disabled={!isEditMode && !!selectedCustomerId}
                    value={formData.phone}
                    onChange={e => setFormData({ ...formData, phone: formatPhoneNumber(e.target.value) })}
                    placeholder=""
                    className={`w-full text-sm border rounded-md py-2 px-3 focus:border-[#711612] shadow-sm font-mono ${
                      !isEditMode && selectedCustomerId ? 'bg-slate-100 text-slate-700 font-semibold cursor-not-allowed border-slate-300' : 'bg-white border-slate-300'
                    }`}
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Email Address</label>
                  <input
                    type="email"
                    disabled={!isEditMode && !!selectedCustomerId}
                    value={formData.email}
                    onChange={e => setFormData({ ...formData, email: e.target.value })}
                    placeholder=""
                    className={`w-full text-sm border rounded-md py-2 px-3 focus:border-[#711612] shadow-sm ${
                      !isEditMode && selectedCustomerId ? 'bg-slate-100 text-slate-700 font-semibold cursor-not-allowed border-slate-300' : 'bg-white border-slate-300'
                    }`}
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Delivery Address *</label>
                  <input
                    type="text"
                    required
                    disabled={!isEditMode && !!selectedCustomerId}
                    value={formData.address}
                    onChange={e => setFormData({ ...formData, address: e.target.value })}
                    placeholder=""
                    className={`w-full text-sm border rounded-md py-2 px-3 focus:border-[#711612] shadow-sm ${
                      !isEditMode && selectedCustomerId ? 'bg-slate-100 text-slate-700 font-semibold cursor-not-allowed border-slate-300' : 'bg-white border-slate-300'
                    }`}
                  />
                </div>
              </div>
            </div>

            {/* 2. ORDER INFORMATION & PRICING (Repeatable Product Sections) */}
            {productItems.map((item, idx) => {
              const calc = itemCalculations[idx];
              const isMultiple = productItems.length > 1;
              return (
                <div
                  key={item.id}
                  ref={(el) => {
                    itemRefs.current[item.id] = el;
                  }}
                  data-testid={`product-section-${idx}`}
                  className="p-6 space-y-4 scroll-mt-20"
                >
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div className="flex items-center gap-2.5 text-[#711612] font-bold text-sm">
                      <Package className="w-4 h-4" />
                      <span>
                        ORDER INFORMATION &amp; PRICING
                        {isMultiple ? ` — PRODUCT #${idx + 1}` : ''}
                      </span>
                      <button
                        type="button"
                        data-testid={`add-product-btn-${idx}`}
                        onClick={handleAddProductItem}
                        title="Add another product to this order"
                        aria-label="Add another product"
                        className="w-7 h-7 rounded-full bg-[#711612] hover:bg-[#57100d] text-white inline-flex items-center justify-center shadow-sm border border-[#D4AF37]/50 transition active:scale-95"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>

                    {isMultiple && (
                      <button
                        type="button"
                        data-testid={`remove-product-btn-${idx}`}
                        onClick={() =>
                          setPendingRemoveProduct({
                            id: item.id,
                            index: idx + 1,
                            name: item.productName.trim(),
                          })
                        }
                        className="px-2.5 py-1.5 rounded-md text-xs font-semibold text-red-600 hover:bg-red-50 border border-red-200 inline-flex items-center gap-1 transition"
                        title={`Remove Product #${idx + 1}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove Product</span>
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-bold text-slate-700 mb-1">Product Name *</label>
                      <input
                        type="text"
                        required
                        value={item.productName}
                        onChange={e =>
                          updateProductItem(item.id, prev => ({ ...prev, productName: e.target.value }))
                        }
                        placeholder=""
                        className="w-full text-sm border border-slate-300 rounded-md py-2 px-3 focus:border-[#711612] shadow-sm"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Product Link / URL <span className="text-[10px] text-slate-400 font-normal">(Optional)</span>
                      </label>
                      <input
                        type="text"
                        value={item.productUrl}
                        onChange={e =>
                          updateProductItem(item.id, prev => ({ ...prev, productUrl: e.target.value }))
                        }
                        placeholder=""
                        className="w-full text-sm border border-slate-300 rounded-md py-2 px-3 focus:border-[#711612] shadow-sm"
                      />
                    </div>

                    {/* Product Photo (Optional) with 2 options: By Link and By Upload */}
                    <ProductPhotoInput
                      required={false}
                      onProcessingChange={(busy) =>
                        setPhotoProcessingMap(prev => ({ ...prev, [item.id]: busy }))
                      }
                      value={item.productImage}
                      onChange={(productImage) =>
                        updateProductItem(item.id, prev => ({ ...prev, productImage }))
                      }
                    />

                    <div className="sm:col-span-2">
                      <label className="block text-xs font-bold text-slate-700 mb-1">Quantity *</label>
                      <input
                        type="number"
                        min="1"
                        required
                        value={item.quantity === 0 ? '' : item.quantity}
                        onChange={e =>
                          updateProductItem(item.id, prev => ({
                            ...prev,
                            quantity: e.target.value === '' ? 0 : parseInt(e.target.value) || 0,
                          }))
                        }
                        placeholder="0"
                        className="w-full sm:max-w-xs text-sm border border-slate-300 rounded-md py-2 px-3 focus:border-[#711612] shadow-sm font-mono"
                      />
                    </div>

                    {/* 2A. Product Cost Price */}
                    <DualCurrencyPriceInput
                      idPrefix={`add-cost-price-${idx}`}
                      sectionTitle="Product Cost Price"
                      usdLabel="Product Cost Price ($)"
                      iqdLabel="Product Cost Price (IQD)"
                      value={item.costSection}
                      onChange={(next) =>
                        updateProductItem(item.id, prev => ({
                          ...prev,
                          costSection: next,
                          ratesTouched: { ...prev.ratesTouched, cost: true },
                        }))
                      }
                      accentClass="border-slate-200 bg-slate-50/70"
                    />

                    {/* 2B. Product Selling Price */}
                    <DualCurrencyPriceInput
                      idPrefix={`add-selling-price-${idx}`}
                      sectionTitle="Product Selling Price"
                      usdLabel="Selling Price ($)"
                      iqdLabel="Selling Price (IQD)"
                      value={item.sellingSection}
                      onChange={(next) =>
                        updateProductItem(item.id, prev => ({
                          ...prev,
                          sellingSection: next,
                          ratesTouched: { ...prev.ratesTouched, selling: true },
                        }))
                      }
                      required
                      accentClass="border-[#D4AF37]/50 bg-amber-50/30"
                    />

                    {/* Calculated Price Summary for this Product */}
                    {(() => {
                      const hasHistoricalShip = isEditMode && (calc.shippingTotalUsd > 0 || calc.costShippingTotalUsd > 0 || calc.weightKg > 0);
                      const hasHistoricalDisc = isEditMode && calc.discountUsd > 0;
                      const showLegacyExtras = hasHistoricalShip || hasHistoricalDisc;
                      return (
                        <div className="sm:col-span-2 p-4 bg-[#EBEAE8]/80 border border-[#D4AF37]/50 rounded-md space-y-3 shadow-sm">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 border-b border-slate-300/60 pb-2">
                            <div>
                              <span className="text-xs font-bold text-slate-700 block">
                                Calculated Price Summary{isMultiple ? ` (Product #${idx + 1})` : ''}
                              </span>
                              <span className="text-[10px] text-slate-500 block">
                                Rates — Cost: {parseValidRate(item.costSection.exchangeRate).toLocaleString()} · Selling: {parseValidRate(item.sellingSection.exchangeRate).toLocaleString()} IQD/USD
                              </span>
                            </div>
                          </div>

                          <div className={`grid grid-cols-1 sm:grid-cols-2 ${showLegacyExtras ? 'lg:grid-cols-3' : 'lg:grid-cols-4'} gap-2 text-xs`}>
                            <div className="bg-white/70 p-2.5 rounded border border-slate-200">
                              <span className="text-slate-500 block text-[11px] font-medium">Cost Subtotal ({calc.qty}x)</span>
                              <span className="font-bold text-slate-700 text-xs block font-mono">
                                ${calc.costTotalUsd.toFixed(2)} ({calc.costTotalIqd.toLocaleString()} IQD)
                              </span>
                            </div>

                            <div className="bg-white/70 p-2.5 rounded border border-slate-200">
                              <span className="text-slate-500 block text-[11px] font-medium">Selling Subtotal ({calc.qty}x)</span>
                              <span className="font-bold text-slate-800 text-xs block font-mono">
                                ${calc.sellingTotalUsd.toFixed(2)} ({calc.sellingTotalIqd.toLocaleString()} IQD)
                              </span>
                            </div>

                            {hasHistoricalShip && (
                              <div className="bg-white/70 p-2.5 rounded border border-slate-200">
                                <span className="text-slate-500 block text-[11px] font-medium">
                                  Historical Shipping{calc.weightKg > 0 ? ` (${calc.weightKg} kg)` : ''}
                                </span>
                                <span className="font-bold text-slate-800 text-xs block font-mono">
                                  Sell: ${calc.shippingTotalUsd.toFixed(2)} ({calc.shippingTotalIqd.toLocaleString()} IQD)
                                </span>
                                <span className="text-[10px] text-slate-500 block font-mono">
                                  Cost: ${calc.costShippingTotalUsd.toFixed(2)} ({calc.costShippingTotalIqd.toLocaleString()} IQD)
                                </span>
                              </div>
                            )}

                            {hasHistoricalDisc && (
                              <div className="bg-white/70 p-2.5 rounded border border-emerald-200">
                                <span className="text-emerald-700 block text-[11px] font-medium">Historical Discount</span>
                                <span className="font-bold text-emerald-700 text-xs block font-mono">
                                  -${calc.discountUsd.toFixed(2)} (-{calc.discountIqd.toLocaleString()} IQD)
                                </span>
                              </div>
                            )}

                            <div className="bg-white/70 p-2.5 rounded border border-slate-200">
                              <span className="text-slate-500 block text-[11px] font-medium">Estimated Profit</span>
                              <span className={`font-bold text-xs block font-mono ${calc.profitUsd >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                                {calc.profitUsd >= 0 ? '+' : ''}${calc.profitUsd.toFixed(2)} ({calc.profitIqd >= 0 ? '+' : ''}{calc.profitIqd.toLocaleString()} IQD)
                              </span>
                            </div>

                            <div className="bg-white/95 p-2.5 rounded border border-[#D4AF37]">
                              <span className="text-slate-600 block text-[11px] font-bold">Grand Total</span>
                              <span className="font-extrabold text-[#711612] text-sm block font-mono">
                                ${calc.totalPriceUsd.toFixed(2)} ({calc.totalPriceIqd.toLocaleString()} IQD)
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                </div>
              );
            })}

            {/* Combined Summary across all products when > 1 product */}
            {productItems.length > 1 && (
              <div className="px-6 py-4 bg-amber-50/70">
                <div className="p-4 rounded-lg bg-white border-2 border-[#D4AF37]/70 shadow-sm space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
                    <span className="text-xs font-extrabold text-[#711612] uppercase tracking-wider">
                      Combined Summary — All {productItems.length} Products ({combinedTotals.qty} total qty)
                    </span>
                    <span className="font-extrabold text-[#711612] text-sm font-mono">
                      Total: ${combinedTotals.totalUsd.toFixed(2)} ({combinedTotals.totalIqd.toLocaleString()} IQD)
                    </span>
                  </div>
                  <div className={`grid grid-cols-1 sm:grid-cols-3 ${isEditMode && (combinedTotals.shippingUsd > 0 || combinedTotals.discountUsd > 0) ? 'lg:grid-cols-4' : ''} gap-2 text-xs`}>
                    <div className="bg-slate-50 p-2 rounded border border-slate-200">
                      <span className="text-slate-500 block text-[10px] font-medium">Total Cost</span>
                      <span className="font-bold text-slate-800 font-mono">
                        ${combinedTotals.costUsd.toFixed(2)} ({combinedTotals.costIqd.toLocaleString()} IQD)
                      </span>
                    </div>
                    <div className="bg-slate-50 p-2 rounded border border-slate-200">
                      <span className="text-slate-500 block text-[10px] font-medium">Total Selling</span>
                      <span className="font-bold text-slate-800 font-mono">
                        ${combinedTotals.sellingUsd.toFixed(2)} ({combinedTotals.sellingIqd.toLocaleString()} IQD)
                      </span>
                    </div>
                    {isEditMode && (combinedTotals.shippingUsd > 0 || combinedTotals.discountUsd > 0) && (
                      <div className="bg-slate-50 p-2 rounded border border-slate-200">
                        <span className="text-slate-500 block text-[10px] font-medium">Historical Shipping &amp; Discount</span>
                        <span className="font-bold text-slate-800 font-mono">
                          +${combinedTotals.shippingUsd.toFixed(2)} / -${combinedTotals.discountUsd.toFixed(2)}
                        </span>
                      </div>
                    )}
                    <div className="bg-slate-50 p-2 rounded border border-slate-200">
                      <span className="text-slate-500 block text-[10px] font-medium">Total Profit</span>
                      <span className={`font-bold font-mono ${combinedTotals.profitUsd >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                        {combinedTotals.profitUsd >= 0 ? '+' : ''}${combinedTotals.profitUsd.toFixed(2)} ({combinedTotals.profitIqd >= 0 ? '+' : ''}{combinedTotals.profitIqd.toLocaleString()} IQD)
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* 3. SHIPPING & STATUS (Optional) */}
            <div className="p-6 space-y-4">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 text-[#711612] font-bold text-sm">
                  <Truck className="w-4 h-4" />
                  <span>{isEditMode ? 'SHIPPING & ORDER STATUS' : 'SHIPPING & INITIAL STATUS'}</span>
                  <span className="text-[11px] text-slate-400 font-normal">(Optional)</span>
                </div>
                {productItems.length > 1 && (
                  <span className="text-[11px] font-semibold text-slate-500">
                    Applied to all {productItems.length} products in this order
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Origin Country <span className="text-[10px] text-slate-400 font-normal">(Optional)</span>
                  </label>
                  <input
                    type="text"
                    value={formData.originCountry}
                    onChange={e => setFormData({ ...formData, originCountry: e.target.value })}
                    placeholder=""
                    className="w-full text-sm border border-slate-300 rounded-md py-2 px-3 focus:border-[#711612] shadow-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Destination Country <span className="text-[10px] text-slate-400 font-normal">(Optional)</span>
                  </label>
                  <input
                    type="text"
                    value={formData.destinationCountry}
                    onChange={e => setFormData({ ...formData, destinationCountry: e.target.value })}
                    placeholder=""
                    className="w-full text-sm border border-slate-300 rounded-md py-2 px-3 focus:border-[#711612] shadow-sm"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1 gap-2">
                    <label htmlFor="add-shipping-method" className="block text-xs font-bold text-slate-700">
                      Shipping Method <span className="text-[10px] text-slate-400 font-normal">(Optional)</span>
                    </label>
                    <button
                      type="button"
                      data-testid="manage-shipping-methods-btn"
                      onClick={() => setManageShippingOpen(true)}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-[#711612] hover:underline"
                    >
                      <Settings2 className="w-3 h-3" />
                      <span>Manage Methods</span>
                    </button>
                  </div>
                  <select
                    id="add-shipping-method"
                    data-testid="shipping-method-select"
                    value={formData.shippingMethod}
                    onChange={e => setFormData({ ...formData, shippingMethod: e.target.value })}
                    className="w-full text-sm border border-slate-300 rounded-md py-2 px-3 focus:border-[#711612] bg-white shadow-sm font-medium text-slate-800"
                  >
                    <option value="">Select Shipping Method</option>
                    {formData.shippingMethod &&
                      !shippingMethods.some(
                        (m) => m.toLowerCase() === formData.shippingMethod.toLowerCase()
                      ) && (
                        <option value={formData.shippingMethod}>{formData.shippingMethod}</option>
                      )}
                    {shippingMethods.map((method) => (
                      <option key={method} value={method}>
                        {method}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Estimated Delivery Date <span className="text-[10px] text-slate-400 font-normal">(Optional)</span>
                  </label>
                  <input
                    type="date"
                    value={formData.estimatedDelivery}
                    onChange={e => setFormData({ ...formData, estimatedDelivery: e.target.value })}
                    className="w-full text-sm border border-slate-300 rounded-md py-2 px-3 focus:border-[#711612] shadow-sm bg-white font-medium text-slate-800"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Approximate Close Date to Get Order
                    <span className="text-[10px] text-slate-400 font-normal ml-1">(Target Close Date)</span>
                  </label>
                  <input
                    type="date"
                    value={formData.approximateDeliveryDate}
                    onChange={e => setFormData({ ...formData, approximateDeliveryDate: e.target.value })}
                    className="w-full text-sm border border-slate-300 rounded-md py-2 px-3 focus:border-[#711612] shadow-sm bg-white font-medium text-slate-800"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isEditMode ? 'Order Status' : 'Initial Order Status'}
                  </label>
                  <select
                    value={formData.status}
                    onChange={e => setFormData({ ...formData, status: e.target.value as OrderStatus })}
                    className="w-full text-sm border border-slate-300 rounded-md py-2 px-3 focus:border-[#711612] bg-white shadow-sm font-medium text-slate-800"
                  >
                    <optgroup label="── In-Progress Milestones ──">
                      <option value="Purchased">1. Purchased</option>
                      <option value="Received in Warehouse">2. Received in Warehouse</option>
                      <option value="Dispatched from Warehouse">3. Dispatched from Warehouse</option>
                      <option value="Arrived">4. Arrived</option>
                    </optgroup>
                    <optgroup label="── Final Resolutions ──">
                      <option value="Done">5. Done (Completed & Delivered)</option>
                      <option value="Canceled">5. Canceled (Order Canceled)</option>
                    </optgroup>
                  </select>
                </div>

                {/* Customer Note (Dashboard only — not shown on website) */}
                <div className="sm:col-span-2">
                  <div className="flex items-center justify-between mb-1">
                    <label htmlFor="add-customer-note" className="text-xs font-bold text-slate-700 inline-flex items-center gap-1.5">
                      <MessageSquare className="w-3.5 h-3.5 text-sky-600" />
                      <span>Customer Note</span>
                    </label>
                  </div>
                  <textarea
                    id="add-customer-note"
                    data-testid="customer-note-input"
                    rows={2}
                    value={formData.customerNote}
                    onChange={e => setFormData({ ...formData, customerNote: e.target.value })}
                    placeholder="Notes about the customer or order..."
                    className="w-full text-sm border border-slate-300 rounded-md py-2 px-3 focus:border-[#711612] bg-white shadow-sm"
                  />
                </div>

                {/* Internal Note (Admin & Staff Only) */}
                <div className="sm:col-span-2">
                  <div className="flex items-center justify-between mb-1">
                    <label htmlFor="add-internal-note" className="text-xs font-bold text-slate-700 inline-flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-[#711612]" />
                      <span>Internal Note</span>
                    </label>
                    <span className="text-[10px] font-semibold text-[#711612] bg-amber-50 border border-[#D4AF37]/50 px-2 py-0.5 rounded-full">
                      Admin &amp; Staff Only — Hidden from Customers
                    </span>
                  </div>
                  <textarea
                    id="add-internal-note"
                    data-testid="internal-note-input"
                    rows={2}
                    value={formData.internalNote}
                    onChange={e => setFormData({ ...formData, internalNote: e.target.value })}
                    placeholder="Private internal notes for admin and staff only..."
                    className="w-full text-sm border border-amber-300/80 rounded-md py-2 px-3 focus:border-[#711612] bg-amber-50/20 shadow-sm"
                  />
                </div>
              </div>
            </div>

            {/* Submit Button Bar */}
            {errorMsg && (
              <div role="alert" className="px-6 py-3 bg-red-50 text-red-700 text-xs font-semibold">
                {errorMsg}
              </div>
            )}
            <div className="p-6 bg-slate-50 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => navigate(backToOrdersUrl)}
                className="px-5 py-2.5 text-xs font-bold text-slate-600 hover:bg-slate-200 rounded-md"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || anyPhotoProcessing}
                className="px-6 py-2.5 bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold uppercase tracking-wider rounded-md shadow flex items-center gap-2 border border-[#D4AF37]/30 transition disabled:opacity-60"
              >
                {submitting ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : isEditMode ? (
                  <Save className="w-4 h-4" />
                ) : (
                  <PlusCircle className="w-4 h-4" />
                )}
                <span>
                  {isEditMode
                    ? 'Save Order Changes'
                    : productItems.length > 1
                      ? `Generate Order (${productItems.length} Products) & Save`
                      : 'Generate Order & Save'}
                </span>
              </button>
            </div>

          </form>
        )}

      </div>

      {/* Confirm Remove Product Modal */}
      <ConfirmModal
        isOpen={!!pendingRemoveProduct}
        title="Remove Product"
        message={
          pendingRemoveProduct
            ? `Are you sure you want to remove Product #${pendingRemoveProduct.index}${
                pendingRemoveProduct.name ? ` ("${pendingRemoveProduct.name}")` : ''
              }? Any details entered for this product will be lost.`
            : ''
        }
        confirmText="Yes, Remove Product"
        cancelText="Cancel"
        type="danger"
        onConfirm={() => {
          if (pendingRemoveProduct) {
            handleRemoveProductItem(pendingRemoveProduct.id);
          }
          setPendingRemoveProduct(null);
        }}
        onCancel={() => setPendingRemoveProduct(null)}
      />

      {/* Shipping Method Management Modal (outside the <form> so Enter key never submits the order form) */}
      <ShippingMethodManagerModal
        isOpen={manageShippingOpen}
        onClose={() => setManageShippingOpen(false)}
        onAdded={(added) => {
          setFormData(prev => ({ ...prev, shippingMethod: added }));
        }}
        onRemoved={(removed) => {
          setFormData(prev => (
            prev.shippingMethod.toLowerCase() === removed.toLowerCase()
              ? { ...prev, shippingMethod: '' }
              : prev
          ));
        }}
      />
    </AdminLayout>
  );
};
