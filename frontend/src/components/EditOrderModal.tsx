import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { X, Save, RefreshCw, User, Package, Truck, ExternalLink, Settings2, MessageSquare, Lock } from 'lucide-react';
import { AdminOrder, Customer, OrderStatus } from '../types';
import { customerApi, orderApi } from '../api';
import { useUnsavedChangesCheck } from '../context/NavigationGuardContext';
import { useSettings } from '../context/SettingsContext';
import { formatPhoneNumber } from '../utils/formatters';
import { ProductPhotoInput } from './ProductPhotoInput';
import { Skeleton, SkeletonRegion } from './skeleton';
import {
  DualCurrencyPriceInput,
  ShippingFeeGroup,
  MonetarySectionState,
  createMonetaryState,
  parseMonetaryNumber,
  parseValidRate,
  roundUsd,
  validateMonetarySection,
} from './DualCurrencyPriceInput';
import { ShippingMethodManagerModal } from './ShippingMethodManager';

interface EditOrderModalProps {
  order: AdminOrder | null;
  onClose: () => void;
  onSave: (orderId: string, updates: Partial<AdminOrder>) => Promise<void>;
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

export const EditOrderModal: React.FC<EditOrderModalProps> = ({ order, onClose, onSave }) => {
  if (!order) return null;

  const { usdToIqdRate, shippingMethods, refreshShippingMethods } = useSettings();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [manageShippingOpen, setManageShippingOpen] = useState(false);

  const buildMonetaryInitials = (ord: AdminOrder) => {
    const baseRate = ord.exchangeRate || usdToIqdRate || 1500;
    const cost = createMonetaryState(
      ord.costPriceUsd ?? 0,
      ord.costPriceIqd,
      ord.costExchangeRate || baseRate,
      ord.costSourceCurrency || 'USD'
    );
    const selling = createMonetaryState(
      ord.sellingPriceUsd ?? ord.productPrice ?? 0,
      ord.sellingPriceIqd,
      ord.sellingExchangeRate || baseRate,
      ord.sellingSourceCurrency || 'USD'
    );
    const costShipping = createMonetaryState(
      ord.costShippingFeeUsd ?? 0,
      ord.costShippingFeeIqd,
      ord.costShippingExchangeRate || baseRate,
      ord.costShippingSourceCurrency || 'USD'
    );
    const sellShipping = createMonetaryState(
      ord.sellShippingFeeUsd ?? ord.shippingFee ?? 0,
      ord.sellShippingFeeIqd ?? ord.shippingFeeIqd,
      ord.sellShippingExchangeRate || ord.shippingExchangeRate || baseRate,
      ord.sellShippingSourceCurrency || ord.shippingSourceCurrency || 'USD'
    );
    const discount = createMonetaryState(
      ord.discountUsd ?? 0,
      ord.discountIqd,
      ord.discountExchangeRate || baseRate,
      ord.discountSourceCurrency || 'USD'
    );
    const weightKg = ord.shippingWeightKg && ord.shippingWeightKg > 0 ? String(ord.shippingWeightKg) : '';
    return { cost, selling, costShipping, sellShipping, discount, weightKg };
  };

  const initialMonetary = buildMonetaryInitials(order);
  const [costSection, setCostSection] = useState<MonetarySectionState>(initialMonetary.cost);
  const [sellingSection, setSellingSection] = useState<MonetarySectionState>(initialMonetary.selling);
  const [shippingWeightKg, setShippingWeightKg] = useState<string>(initialMonetary.weightKg);
  const [costShippingSection, setCostShippingSection] = useState<MonetarySectionState>(initialMonetary.costShipping);
  const [sellShippingSection, setSellShippingSection] = useState<MonetarySectionState>(initialMonetary.sellShipping);
  const [discountSection, setDiscountSection] = useState<MonetarySectionState>(initialMonetary.discount);

  const [formData, setFormData] = useState({
    customerId: order.customerId || '',
    status: (order.status || 'Purchased') as OrderStatus,
    customerName: order.customerName || '',
    phone: order.phone || '',
    email: order.email || '',
    address: order.address || '',
    productName: order.productName || '',
    productUrl: order.productUrl || '',
    productImage: order.productImage || '',
    quantity: order.quantity || 1,
    currency: order.currency || 'USD',
    originCountry: order.originCountry || '',
    destinationCountry: order.destinationCountry || '',
    shippingMethod: order.shippingMethod || '',
    estimatedDelivery: toDateInputValue(order.estimatedDelivery),
    approximateDeliveryDate: toDateInputValue(order.approximateDeliveryDate),
    customerNote: order.customerNote || '',
    internalNote: order.internalNote ?? order.notes ?? '',
  });

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // Customer picked in the directory whose contact details differ from the order's: ask before copying
  const [copyOffer, setCopyOffer] = useState<Customer | null>(null);
  // The order list leaves out uploaded photos: load the order's own photo before it can be saved
  const [photoLoading, setPhotoLoading] = useState(false);
  const [photoLoadFailed, setPhotoLoadFailed] = useState(false);
  const [photoReloadKey, setPhotoReloadKey] = useState(0);
  // Compression of a newly chosen photo is still running
  const [photoProcessing, setPhotoProcessing] = useState(false);
  // The photo the order had when it was opened: productImage is only sent when the admin changed it
  const originalPhotoRef = React.useRef<string>(order.productImage || '');
  const [initialSnapshot, setInitialSnapshot] = useState<string>('');

  const currentSnapshot = JSON.stringify({
    formData,
    costSection,
    sellingSection,
    shippingWeightKg,
    costShippingSection,
    sellShippingSection,
    discountSection,
  });
  useUnsavedChangesCheck(!!initialSnapshot && currentSnapshot !== initialSnapshot);

  // The parent may hand over a fresh copy of the same order (e.g. the full order after the list
  // copy): never throw away what the admin already typed.
  const openedOrderIdRef = React.useRef<string>('');
  const dirtyRef = React.useRef(false);
  dirtyRef.current = !!initialSnapshot && currentSnapshot !== initialSnapshot;

  useEffect(() => {
    const sameOrder = openedOrderIdRef.current === order?.orderId;
    openedOrderIdRef.current = order?.orderId || '';
    if (sameOrder && dirtyRef.current) {
      // Keep the typed values; only take a photo the form does not have yet
      const photo = order?.productImage || '';
      if (photo) {
        originalPhotoRef.current = originalPhotoRef.current || photo;
        setFormData(prev => (prev.productImage ? prev : { ...prev, productImage: photo }));
      }
      return;
    }
    setCopyOffer(null);
    if (order) {
      const m = buildMonetaryInitials(order);
      const initial = {
        customerId: order.customerId || '',
        status: (order.status || 'Purchased') as OrderStatus,
        customerName: order.customerName || '',
        phone: order.phone || '',
        email: order.email || '',
        address: order.address || '',
        productName: order.productName || '',
        productUrl: order.productUrl || '',
        productImage: order.productImage || '',
        quantity: order.quantity || 1,
        currency: order.currency || 'USD',
        originCountry: order.originCountry || '',
        destinationCountry: order.destinationCountry || '',
        shippingMethod: order.shippingMethod || '',
        estimatedDelivery: toDateInputValue(order.estimatedDelivery),
        approximateDeliveryDate: toDateInputValue(order.approximateDeliveryDate),
        customerNote: order.customerNote || '',
        internalNote: order.internalNote ?? order.notes ?? '',
      };
      setFormData(initial);
      setCostSection(m.cost);
      setSellingSection(m.selling);
      setShippingWeightKg(m.weightKg);
      setCostShippingSection(m.costShipping);
      setSellShippingSection(m.sellShipping);
      setDiscountSection(m.discount);
      setInitialSnapshot(JSON.stringify({
        formData: initial,
        costSection: m.cost,
        sellingSection: m.selling,
        shippingWeightKg: m.weightKg,
        costShippingSection: m.costShipping,
        sellShippingSection: m.sellShipping,
        discountSection: m.discount,
      }));
      originalPhotoRef.current = order.productImage || '';
    }

    const fetchCustomers = async () => {
      try {
        const [custs] = await Promise.all([
          customerApi.getCustomers(),
          refreshShippingMethods().catch(() => []),
        ]);
        setCustomers(custs);
        // Show the Customer ID the order is attached to. Never guess one from the name or phone:
        // saving would then attach the order (and show it) to the wrong customer.
        setSelectedCustomerId((order.customerId || '').trim().toUpperCase());
      } catch (err) {
        console.error('Failed to load customers list for edit modal:', err);
      }
    };
    fetchCustomers();
  }, [order, refreshShippingMethods]);

  // The order list leaves out uploaded photos: load this order's own photo (again on Retry)
  useEffect(() => {
    let cancelled = false;
    setPhotoLoadFailed(false);
    if (order?.productImageOmitted && !order.productImage) {
      setPhotoLoading(true);
      orderApi.getOrder(order.orderId)
        .then(full => {
          if (cancelled) return;
          const photo = full?.productImage || '';
          originalPhotoRef.current = photo;
          // Only fill the photo if the admin has not chosen a new one meanwhile
          setFormData(prev => (prev.productImage ? prev : { ...prev, productImage: photo }));
          setInitialSnapshot(prev => {
            try {
              const snap = JSON.parse(prev);
              return JSON.stringify({
                ...snap,
                formData: { ...snap.formData, productImage: snap.formData.productImage || photo },
              });
            } catch (e) {
              return prev;
            }
          });
        })
        .catch(() => {
          if (!cancelled) setPhotoLoadFailed(true);
        })
        .finally(() => { if (!cancelled) setPhotoLoading(false); });
    } else {
      setPhotoLoading(false);
    }
    return () => { cancelled = true; };
  }, [order, photoReloadKey]);

  // Saving is blocked until the order's own photo is known (or the admin chose a new one)
  const photoBlocked = photoLoading || photoProcessing || (photoLoadFailed && !formData.productImage);

  const handleSelectCustomer = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const custId = e.target.value;
    setSelectedCustomerId(custId);

    if (!custId) {
      // "Not attached": the order is no longer linked to any Customer ID
      setFormData(prev => ({ ...prev, customerId: '' }));
      return;
    }

    const selectedCust = customers.find(c => (c.customerId || '').trim().toUpperCase() === custId);
    // Attaching the order to a Customer ID never silently overwrites the order's own contact details
    setFormData(prev => ({ ...prev, customerId: selectedCust?.customerId || custId }));
    if (selectedCust) {
      const differs =
        (selectedCust.name || '') !== formData.customerName ||
        (selectedCust.phone || '').replace(/\D/g, '') !== formData.phone.replace(/\D/g, '') ||
        (selectedCust.email || '') !== formData.email ||
        (selectedCust.address || '') !== formData.address;
      setCopyOffer(differs ? selectedCust : null);
    } else {
      setCopyOffer(null);
    }
  };

  const copyCustomerDetails = (cust: Customer) => {
    setFormData(prev => ({
      ...prev,
      customerName: cust.name || prev.customerName,
      phone: cust.phone ? formatPhoneNumber(cust.phone) : prev.phone,
      email: cust.email || '',
      address: cust.address || prev.address,
    }));
    setCopyOffer(null);
  };

  // The directory customer this order belongs to (the order keeps its own copy of the phone)
  const selectedCust = selectedCustomerId
    ? customers.find(c => (c.customerId || '').trim().toUpperCase() === selectedCustomerId)
    : undefined;

  const qty = Number(formData.quantity) || 0;
  const weightKgNum = parseMonetaryNumber(shippingWeightKg);
  const weightMult = weightKgNum > 0 ? weightKgNum : 1;

  const costUnitUsd = roundUsd(parseMonetaryNumber(costSection.usd));
  const costUnitIqd = Math.round(parseMonetaryNumber(costSection.iqd));
  const sellingUnitUsd = roundUsd(parseMonetaryNumber(sellingSection.usd));
  const sellingUnitIqd = Math.round(parseMonetaryNumber(sellingSection.iqd));

  const costShippingUnitUsd = roundUsd(parseMonetaryNumber(costShippingSection.usd));
  const costShippingUnitIqd = Math.round(parseMonetaryNumber(costShippingSection.iqd));
  const sellShippingUnitUsd = roundUsd(parseMonetaryNumber(sellShippingSection.usd));
  const sellShippingUnitIqd = Math.round(parseMonetaryNumber(sellShippingSection.iqd));

  const costShippingTotalUsd = roundUsd(weightMult * costShippingUnitUsd);
  const costShippingTotalIqd = Math.round(weightMult * costShippingUnitIqd);
  const shippingTotalUsd = roundUsd(weightMult * sellShippingUnitUsd);
  const shippingTotalIqd = Math.round(weightMult * sellShippingUnitIqd);

  const discountUsd = roundUsd(parseMonetaryNumber(discountSection.usd));
  const discountIqd = Math.round(parseMonetaryNumber(discountSection.iqd));

  const costTotalUsd = roundUsd(qty * costUnitUsd);
  const costTotalIqd = Math.round(qty * costUnitIqd);
  const sellingTotalUsd = roundUsd(qty * sellingUnitUsd);
  const sellingTotalIqd = Math.round(qty * sellingUnitIqd);

  const grossTotalUsd = roundUsd(sellingTotalUsd + shippingTotalUsd);
  const totalPriceUsd = Math.max(0, roundUsd(grossTotalUsd - discountUsd));
  const totalPriceIqd = Math.max(0, Math.round(sellingTotalIqd + shippingTotalIqd - discountIqd));
  const profitUsd = roundUsd(sellingTotalUsd + shippingTotalUsd - costTotalUsd - costShippingTotalUsd - discountUsd);
  const profitIqd = Math.round(sellingTotalIqd + shippingTotalIqd - costTotalIqd - costShippingTotalIqd - discountIqd);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (photoLoading) {
      setError('The product photo is still loading. Please wait a moment and save again.');
      return;
    }
    if (photoProcessing) {
      setError('The product photo is still being prepared. Please wait a moment and save again.');
      return;
    }
    if (photoLoadFailed && !formData.productImage) {
      setError('The product photo of this order could not be loaded. Press Retry before saving.');
      return;
    }
    setSaving(true);
    setError('');

    if (!formData.customerName.trim()) {
      setError('Please enter Customer Name.');
      setSaving(false);
      return;
    }
    if (!formData.phone.trim()) {
      setError('Please enter Phone Number.');
      setSaving(false);
      return;
    }
    // A changed phone must be a full number (older orders with a short number can still be saved unchanged)
    const phoneDigits = formData.phone.replace(/\D/g, '');
    if (phoneDigits !== (order.phone || '').replace(/\D/g, '') && (phoneDigits.length < 10 || phoneDigits.length > 15)) {
      setError('Phone number must be a full phone number (at least 10-11 digits, e.g. 0770 156 6233).');
      setSaving(false);
      return;
    }
    if (!formData.address.trim()) {
      setError('Please enter Delivery Address.');
      setSaving(false);
      return;
    }
    if (!formData.productName.trim()) {
      setError('Please enter Product Name.');
      setSaving(false);
      return;
    }
    if (!formData.productImage?.trim()) {
      setError('Product Photo is required. Please provide a photo either by Link or by Upload.');
      setSaving(false);
      return;
    }
    if (qty <= 0) {
      setError('Please enter a valid Quantity (must be greater than 0).');
      setSaving(false);
      return;
    }
    const costErr = validateMonetarySection('Product Cost Price', costSection, false);
    if (costErr) {
      setError(costErr);
      setSaving(false);
      return;
    }
    const sellingErr = validateMonetarySection('Product Selling Price', sellingSection, true);
    if (sellingErr) {
      setError(sellingErr);
      setSaving(false);
      return;
    }
    if (shippingWeightKg.trim() !== '') {
      const w = Number(shippingWeightKg.trim());
      if (!Number.isFinite(w) || w < 0) {
        setError('Shipping Quantity (kg) must be a valid non-negative number.');
        setSaving(false);
        return;
      }
    }
    const costShipErr = validateMonetarySection('Cost Shipping Fee', costShippingSection, false);
    if (costShipErr) {
      setError(costShipErr);
      setSaving(false);
      return;
    }
    const sellShipErr = validateMonetarySection('Sell Shipping Fee', sellShippingSection, false);
    if (sellShipErr) {
      setError(sellShipErr);
      setSaving(false);
      return;
    }
    const discountErr = validateMonetarySection('Discount', discountSection, false);
    if (discountErr) {
      setError(discountErr);
      setSaving(false);
      return;
    }
    if (discountUsd > grossTotalUsd + 0.01) {
      setError('Discount cannot exceed the order total (Selling Subtotal + Shipping Fee).');
      setSaving(false);
      return;
    }
    if (!formData.originCountry.trim()) {
      setError('Please enter Origin Country.');
      setSaving(false);
      return;
    }
    if (!formData.destinationCountry.trim()) {
      setError('Please enter Destination Country.');
      setSaving(false);
      return;
    }
    if (!formData.shippingMethod.trim()) {
      setError('Please select a Shipping Method.');
      setSaving(false);
      return;
    }
    if (!formData.estimatedDelivery.trim()) {
      setError('Please enter Estimated Delivery Date.');
      setSaving(false);
      return;
    }

    try {
      const costRate = parseValidRate(costSection.exchangeRate) || usdToIqdRate;
      const sellingRate = parseValidRate(sellingSection.exchangeRate) || usdToIqdRate;
      const costShippingRate = parseValidRate(costShippingSection.exchangeRate) || usdToIqdRate;
      const sellShippingRate = parseValidRate(sellShippingSection.exchangeRate) || usdToIqdRate;
      const discountRate = parseValidRate(discountSection.exchangeRate) || usdToIqdRate;

      const updates: Partial<AdminOrder> = {
        ...formData,
        // The Customer ID picked in the directory decides which customer account sees this order ('' = none)
        customerId: selectedCustomerId,
        productUrl: formData.productUrl.trim(),
        productImage: formData.productImage?.trim() || '',
        productPrice: sellingUnitUsd,
        shippingWeightKg: weightKgNum,
        shippingFee: shippingTotalUsd,
        shippingFeeIqd: shippingTotalIqd,
        shippingExchangeRate: sellShippingRate,
        shippingSourceCurrency: sellShippingSection.sourceCurrency,
        costShippingFeeUsd: costShippingUnitUsd,
        costShippingFeeIqd: costShippingUnitIqd,
        costShippingExchangeRate: costShippingRate,
        costShippingSourceCurrency: costShippingSection.sourceCurrency,
        sellShippingFeeUsd: sellShippingUnitUsd,
        sellShippingFeeIqd: sellShippingUnitIqd,
        sellShippingExchangeRate: sellShippingRate,
        sellShippingSourceCurrency: sellShippingSection.sourceCurrency,
        totalPrice: totalPriceUsd,
        totalPriceIqd,
        currency: 'USD',
        costPriceUsd: costUnitUsd,
        costPriceIqd: costUnitIqd,
        costExchangeRate: costRate,
        costFullAmount: true,
        costSourceCurrency: costSection.sourceCurrency,
        sellingPriceUsd: sellingUnitUsd,
        sellingPriceIqd: sellingUnitIqd,
        sellingExchangeRate: sellingRate,
        sellingFullAmount: true,
        sellingSourceCurrency: sellingSection.sourceCurrency,
        discountUsd,
        discountIqd,
        discountExchangeRate: discountRate,
        discountFullAmount: true,
        discountSourceCurrency: discountSection.sourceCurrency,
        customerNote: formData.customerNote.trim(),
        internalNote: formData.internalNote.trim(),
        notes: formData.internalNote.trim(),
        // The USD->IQD rate in force when this edit was saved
        exchangeRate: sellingRate,
      };
      // Never send the photo unless the admin changed it (an unchanged or unloaded photo stays as stored)
      if ((formData.productImage?.trim() || '') === (originalPhotoRef.current || '').trim()) {
        delete (updates as any).productImage;
      }
      delete (updates as any).productImageOmitted;

      await onSave(order.orderId, updates);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to save order changes');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div 
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm overflow-y-auto animate-fade-in"
      onClick={(e) => e.stopPropagation()}
    >
      <div 
        className="relative bg-white rounded-lg shadow-2xl max-w-3xl w-full my-8 overflow-hidden border border-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        
        {/* Header */}
        <div className="bg-[#711612] text-white px-6 py-4 flex items-center justify-between">
          <div>
            <h3 className="font-bold text-base">Edit Order Details</h3>
            <span className="text-xs text-amber-200 font-mono">Order ID: {order.orderId}</span>
          </div>
          <button 
            type="button"
            onClick={onClose} 
            className="p-1 text-white/80 hover:text-white"
            title="Close editor"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-6 max-h-[80vh] overflow-y-auto">
          {error && (
            <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg flex items-center gap-2">
              <span className="font-medium">{error}</span>
            </div>
          )}

          {/* 1. CUSTOMER INFORMATION */}
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b pb-2">
              <div className="flex items-center gap-2 text-[#711612] font-bold text-sm">
                <User className="w-4 h-4" />
                <span>CUSTOMER INFORMATION</span>
              </div>
              {formData.customerName && (
                <Link
                  to={`/admin/customers?search=${encodeURIComponent(formData.customerName)}&phone=${encodeURIComponent(formData.phone || '')}`}
                  target="_blank"
                  className="text-xs text-[#711612] hover:text-[#94201C] hover:underline font-bold inline-flex items-center gap-1 transition"
                  title="Open customer profile in Customers Directory"
                >
                  <span>View Customer Profile</span>
                  <ExternalLink className="w-3 h-3" />
                </Link>
              )}
            </div>

            {/* Customer Directory Dropdown */}
            <div className="bg-amber-50/70 p-3.5 rounded-xl border border-[#D4AF37]/40 space-y-1.5">
              <label htmlFor="edit-order-customer" className="block text-xs font-bold text-[#711612] uppercase tracking-wider">
                Customer ID (select from Directory)
              </label>
              <p className="text-[11px] text-slate-600">
                The customer whose account shows this order. Pick a customer to attach an older order to their Customer ID.
              </p>
              <select
                id="edit-order-customer"
                data-testid="edit-order-customer"
                value={selectedCustomerId}
                onChange={handleSelectCustomer}
                className="w-full text-sm border border-slate-300 rounded-lg py-2 px-3 focus:border-[#711612] focus:ring-2 focus:ring-[#711612]/20 bg-white font-medium text-slate-800 shadow-sm"
              >
                <option value="">Not attached to a customer</option>
                {selectedCustomerId && !customers.some(c => (c.customerId || '').trim().toUpperCase() === selectedCustomerId) && (
                  <option value={selectedCustomerId}>{selectedCustomerId} (not in directory)</option>
                )}
                {customers.map(c => (
                  <option key={c._id || c.customerId} value={(c.customerId || '').trim().toUpperCase()}>
                    {c.name} ({c.customerId}) - {formatPhoneNumber(c.phone)}
                  </option>
                ))}
              </select>
              {copyOffer && (
                <div data-testid="copy-contact-offer" className="mt-2 p-3 bg-white border border-[#D4AF37]/60 rounded-lg space-y-2">
                  <p className="text-xs font-bold text-slate-800">Also copy this customer's contact details to the order?</p>
                  <p className="text-[11px] text-slate-600">
                    {copyOffer.name} · {formatPhoneNumber(copyOffer.phone || '')}{copyOffer.email ? ` · ${copyOffer.email}` : ''}{copyOffer.address ? ` · ${copyOffer.address}` : ''}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => copyCustomerDetails(copyOffer)}
                      className="px-3 py-1.5 text-xs font-bold rounded-md bg-[#711612] text-white hover:bg-[#57100d]"
                    >
                      Yes, copy name, phone, email and address
                    </button>
                    <button
                      type="button"
                      onClick={() => setCopyOffer(null)}
                      className="px-3 py-1.5 text-xs font-bold rounded-md border border-slate-300 text-slate-700 hover:bg-slate-50"
                    >
                      No, keep the order's details
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-bold text-slate-700">Customer Name *</label>
                  {formData.customerName && (
                    <Link
                      to={`/admin/customers?search=${encodeURIComponent(formData.customerName)}&phone=${encodeURIComponent(formData.phone || '')}`}
                      target="_blank"
                      className="text-[11px] text-[#711612] hover:underline font-bold inline-flex items-center gap-1"
                      title="Open customer profile in Customers Directory"
                    >
                      <span>View in Directory</span>
                      <ExternalLink className="w-2.5 h-2.5" />
                    </Link>
                  )}
                </div>
                <input
                  type="text"
                  required
                  value={formData.customerName}
                  onChange={e => setFormData({ ...formData, customerName: e.target.value })}
                  className={`w-full text-sm border rounded-md py-2 px-3 focus:border-[#711612] shadow-sm ${
                    'bg-white border-slate-300'
                  }`}
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Phone Number *</label>
                <input
                  type="text"
                  required
                  value={formData.phone}
                  onChange={e => setFormData({ ...formData, phone: formatPhoneNumber(e.target.value) })}
                  className="w-full text-sm border rounded-md py-2 px-3 focus:border-[#711612] shadow-sm font-mono bg-white border-slate-300"
                />
                {selectedCust && selectedCust.phone &&
                  selectedCust.phone.replace(/\D/g, '') !== formData.phone.replace(/\D/g, '') && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2 py-1">
                    <span>
                      Customer's current phone: <span className="font-mono font-bold">{formatPhoneNumber(selectedCust.phone)}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setFormData(prev => ({ ...prev, phone: formatPhoneNumber(selectedCust.phone) }))}
                      className="ml-auto px-2 py-0.5 rounded bg-[#711612] text-white font-bold hover:bg-[#94201C]"
                    >
                      Use this number
                    </button>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Email Address</label>
                <input
                  type="email"
                  value={formData.email}
                  onChange={e => setFormData({ ...formData, email: e.target.value })}
                  className={`w-full text-sm border rounded-md py-2 px-3 focus:border-[#711612] shadow-sm ${
                    'bg-white border-slate-300'
                  }`}
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Delivery Address *</label>
                <input
                  type="text"
                  required
                  value={formData.address}
                  onChange={e => setFormData({ ...formData, address: e.target.value })}
                  className={`w-full text-sm border rounded-md py-2 px-3 focus:border-[#711612] shadow-sm ${
                    'bg-white border-slate-300'
                  }`}
                />
              </div>
            </div>
          </div>

          {/* 2. PRODUCT INFORMATION */}
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-[#711612] font-bold text-sm border-b pb-2">
              <Package className="w-4 h-4" />
              <span>PRODUCT INFORMATION</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-slate-700 mb-1">Product Name *</label>
                <input
                  type="text"
                  required
                  value={formData.productName}
                  onChange={e => setFormData({ ...formData, productName: e.target.value })}
                  className="w-full text-sm border border-slate-300 rounded-md py-2 px-3 focus:border-[#711612] shadow-sm"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Product Link / URL <span className="text-[10px] text-slate-400 font-normal">(Optional)</span>
                </label>
                <input
                  type="text"
                  value={formData.productUrl}
                  onChange={e => setFormData({ ...formData, productUrl: e.target.value })}
                  placeholder="https://..."
                  className="w-full text-sm border border-slate-300 rounded-md py-2 px-3 focus:border-[#711612] shadow-sm"
                />
              </div>

              {/* Product Photo with 2 options: By Link and By Upload */}
              {/* While the full order (with its uploaded photo) loads: the photo field as a skeleton */}
              {photoLoading && (
                <SkeletonRegion name="edit-photo" label="Loading the order's product photo…" className="sm:col-span-2 space-y-2.5">
                  <div data-testid="edit-photo-loading" aria-hidden="true" className="space-y-2.5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="space-y-1.5">
                        <Skeleton className="h-3 w-28" />
                        <Skeleton className="h-3 w-64 max-w-full" />
                      </div>
                      <Skeleton className="h-8 w-48 rounded-lg" />
                    </div>
                    <Skeleton className="h-9 w-full rounded-md" />
                    <div className="flex items-center gap-3 p-2.5 rounded-lg border border-slate-200">
                      <Skeleton className="w-14 h-14 rounded-lg flex-shrink-0" />
                      <div className="flex-1 space-y-1.5">
                        <Skeleton className="h-3 w-40" />
                        <Skeleton className="h-3 w-24" />
                      </div>
                    </div>
                  </div>
                </SkeletonRegion>
              )}
              {photoLoadFailed && !photoLoading && (
                <div data-testid="edit-photo-load-failed" className="sm:col-span-2 p-2.5 text-xs bg-red-50 border border-red-200 rounded-md text-red-700 flex flex-wrap items-center gap-2">
                  <span className="font-medium">The product photo of this order could not be loaded. Saving is blocked so the photo is not lost.</span>
                  <button
                    type="button"
                    onClick={() => setPhotoReloadKey(k => k + 1)}
                    className="ml-auto px-3 py-1 rounded-md bg-[#711612] text-white font-bold hover:bg-[#57100d]"
                  >
                    Retry
                  </button>
                </div>
              )}
              {!photoLoading && <ProductPhotoInput
                value={formData.productImage}
                onChange={(productImage) => setFormData(prev => ({ ...prev, productImage }))}
                onProcessingChange={setPhotoProcessing}
              />}

              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-slate-700 mb-1">Quantity *</label>
                <input
                  type="number"
                  min="1"
                  required
                  value={formData.quantity === 0 ? '' : formData.quantity}
                  onChange={e => setFormData({ ...formData, quantity: e.target.value === '' ? 0 : parseInt(e.target.value) || 0 })}
                  className="w-full sm:max-w-xs text-sm border border-slate-300 rounded-md py-2 px-3 focus:border-[#711612] shadow-sm font-mono"
                />
              </div>

              {/* Product Cost Price */}
              <DualCurrencyPriceInput
                idPrefix="edit-cost-price"
                sectionTitle="Product Cost Price"
                usdLabel="Product Cost Price ($)"
                iqdLabel="Product Cost Price (IQD)"
                value={costSection}
                onChange={setCostSection}
                accentClass="border-slate-200 bg-slate-50/70"
              />

              {/* Product Selling Price */}
              <DualCurrencyPriceInput
                idPrefix="edit-selling-price"
                sectionTitle="Product Selling Price"
                usdLabel="Selling Price ($)"
                iqdLabel="Selling Price (IQD)"
                value={sellingSection}
                onChange={setSellingSection}
                required
                accentClass="border-[#D4AF37]/50 bg-amber-50/30"
              />

              {/* Shipping Fee (Quantity in kg + Cost & Sell Shipping Fees) */}
              <ShippingFeeGroup
                idPrefix="edit-shipping-fee"
                weightKg={shippingWeightKg}
                onWeightKgChange={setShippingWeightKg}
                costShipping={costShippingSection}
                onCostShippingChange={setCostShippingSection}
                sellShipping={sellShippingSection}
                onSellShippingChange={setSellShippingSection}
              />

              {/* Discount */}
              <DualCurrencyPriceInput
                idPrefix="edit-discount"
                sectionTitle="Discount"
                usdLabel="Discount ($)"
                iqdLabel="Discount (IQD)"
                value={discountSection}
                onChange={setDiscountSection}
                accentClass="border-emerald-200/80 bg-emerald-50/30"
              />

              {/* Total Price Display */}
              <div className="sm:col-span-2 p-4 bg-[#EBEAE8]/80 border border-[#D4AF37]/50 rounded-md space-y-3 shadow-sm">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 border-b border-slate-300/60 pb-2">
                  <div>
                    <span className="text-xs font-bold text-slate-700 block">Calculated Price Summary</span>
                    <span className="text-[10px] text-slate-500 block">
                      Rates — Cost: {parseValidRate(costSection.exchangeRate).toLocaleString()} · Selling: {parseValidRate(sellingSection.exchangeRate).toLocaleString()} · Ship Cost: {parseValidRate(costShippingSection.exchangeRate).toLocaleString()} · Ship Sell: {parseValidRate(sellShippingSection.exchangeRate).toLocaleString()} · Discount: {parseValidRate(discountSection.exchangeRate).toLocaleString()} IQD/USD
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
                  <div className="bg-white/70 p-2.5 rounded border border-slate-200">
                    <span className="text-slate-500 block text-[11px] font-medium">Cost Subtotal ({qty}x)</span>
                    <span className="font-bold text-slate-700 text-xs block font-mono">
                      ${costTotalUsd.toFixed(2)} ({costTotalIqd.toLocaleString()} IQD)
                    </span>
                  </div>

                  <div className="bg-white/70 p-2.5 rounded border border-slate-200">
                    <span className="text-slate-500 block text-[11px] font-medium">Selling Subtotal ({qty}x)</span>
                    <span className="font-bold text-slate-800 text-xs block font-mono">
                      ${sellingTotalUsd.toFixed(2)} ({sellingTotalIqd.toLocaleString()} IQD)
                    </span>
                  </div>

                  <div className="bg-white/70 p-2.5 rounded border border-slate-200">
                    <span className="text-slate-500 block text-[11px] font-medium">
                      Shipping Fee{weightKgNum > 0 ? ` (${weightKgNum} kg)` : ''}
                    </span>
                    <span className="font-bold text-slate-800 text-xs block font-mono">
                      Sell: ${shippingTotalUsd.toFixed(2)} ({shippingTotalIqd.toLocaleString()} IQD)
                    </span>
                    <span className="text-[10px] text-slate-500 block font-mono">
                      Cost: ${costShippingTotalUsd.toFixed(2)} ({costShippingTotalIqd.toLocaleString()} IQD)
                    </span>
                  </div>

                  <div className="bg-white/70 p-2.5 rounded border border-emerald-200">
                    <span className="text-emerald-700 block text-[11px] font-medium">Discount</span>
                    <span className="font-bold text-emerald-700 text-xs block font-mono">
                      -${discountUsd.toFixed(2)} (-{discountIqd.toLocaleString()} IQD)
                    </span>
                  </div>

                  <div className="bg-white/70 p-2.5 rounded border border-slate-200">
                    <span className="text-slate-500 block text-[11px] font-medium">Estimated Profit (Admin)</span>
                    <span className={`font-bold text-xs block font-mono ${profitUsd >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                      {profitUsd >= 0 ? '+' : ''}${profitUsd.toFixed(2)} ({profitIqd >= 0 ? '+' : ''}{profitIqd.toLocaleString()} IQD)
                    </span>
                  </div>

                  <div className="bg-white/95 p-2.5 rounded border border-[#D4AF37]">
                    <span className="text-slate-600 block text-[11px] font-bold">Grand Total</span>
                    <span className="font-extrabold text-[#711612] text-sm block font-mono">
                      ${totalPriceUsd.toFixed(2)} ({totalPriceIqd.toLocaleString()} IQD)
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 3. SHIPPING & ORDER STATUS */}
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-[#711612] font-bold text-sm border-b pb-2">
              <Truck className="w-4 h-4" />
              <span>SHIPPING & ORDER STATUS</span>
            </div>

            {/* Order Status Dropdown */}
            <div className="bg-amber-50/60 p-4 sm:p-5 rounded-2xl border border-[#D4AF37]/50 shadow-sm space-y-3">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-extrabold text-[#711612] uppercase tracking-wider">
                  Order Status *
                </label>
                <span className="text-[11px] font-semibold text-slate-500">
                  Active: <strong className="text-[#711612] font-extrabold">{formData.status}</strong>
                </span>
              </div>

              {/* Status Select with Grouping */}
              <select
                value={formData.status}
                onChange={e => setFormData({ ...formData, status: e.target.value as OrderStatus })}
                className="w-full text-sm font-semibold border border-slate-300 rounded-xl py-2.5 px-3 bg-white focus:border-[#711612] focus:ring-2 focus:ring-[#711612]/20 shadow-sm text-slate-800"
              >
                <optgroup label="── In-Progress Milestones ──">
                  <option value="Purchased">1. Purchased</option>
                  <option value="Received in Warehouse">2. Received in Warehouse</option>
                  <option value="Dispatched from Warehouse">3. Dispatched from Warehouse</option>
                  <option value="Arrived">4. Arrived</option>
                </optgroup>
                <optgroup label="── Final Resolution (Choose One) ──">
                  <option value="Done">5. Done (Completed & Delivered)</option>
                  <option value="Canceled">5. Canceled (Order Canceled)</option>
                </optgroup>
              </select>

              {/* Sequential Milestones Buttons (Steps 1 to 4) */}
              <div className="space-y-1.5 pt-1">
                <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                  Milestone Progress (Steps 1–4):
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {[
                    { id: 'Purchased', label: 'Purchased', num: '01' },
                    { id: 'Received in Warehouse', label: 'In Warehouse', num: '02' },
                    { id: 'Dispatched from Warehouse', label: 'Dispatched', num: '03' },
                    { id: 'Arrived', label: 'Arrived', num: '04' },
                  ].map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setFormData({ ...formData, status: st.id as OrderStatus })}
                      className={`py-2 px-2 rounded-xl text-xs font-bold border text-center transition-all ${
                        formData.status === st.id
                          ? 'bg-[#711612] text-white border-[#711612] shadow-sm ring-2 ring-[#D4AF37]/40'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <div className="text-[9px] text-[#D4AF37] uppercase font-mono">Step {st.num}</div>
                      <div className="truncate">{st.label}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Final Step Outcome: Done or Canceled */}
              <div className="space-y-1.5 pt-1 border-t border-slate-200/80">
                <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                  Final Step Outcome (Choose Done or Canceled):
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setFormData({ ...formData, status: 'Done' })}
                    className={`py-2.5 px-3 rounded-xl text-xs font-extrabold border transition-all flex items-center justify-center gap-1.5 ${
                      formData.status === 'Done'
                        ? 'bg-emerald-600 text-white border-emerald-700 shadow-md ring-2 ring-emerald-300'
                        : 'bg-white text-emerald-700 border-emerald-200 hover:bg-emerald-50'
                    }`}
                  >
                    <span>✓ Done (Completed & Delivered)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormData({ ...formData, status: 'Canceled' })}
                    className={`py-2.5 px-3 rounded-xl text-xs font-extrabold border transition-all flex items-center justify-center gap-1.5 ${
                      formData.status === 'Canceled'
                        ? 'bg-red-600 text-white border-red-700 shadow-md ring-2 ring-red-300'
                        : 'bg-white text-red-700 border-red-200 hover:bg-red-50'
                    }`}
                  >
                    <span>✕ Canceled (Order Canceled)</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Origin Country *</label>
                <input
                  type="text"
                  required
                  value={formData.originCountry}
                  onChange={e => setFormData({ ...formData, originCountry: e.target.value })}
                  placeholder="e.g. China, USA"
                  className="w-full text-sm border border-slate-300 rounded-md py-2 px-3 focus:border-[#711612] shadow-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Destination Country *</label>
                <input
                  type="text"
                  required
                  value={formData.destinationCountry}
                  onChange={e => setFormData({ ...formData, destinationCountry: e.target.value })}
                  placeholder="e.g. Iraq"
                  className="w-full text-sm border border-slate-300 rounded-md py-2 px-3 focus:border-[#711612] shadow-sm"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1 gap-2">
                  <label htmlFor="edit-shipping-method" className="block text-xs font-bold text-slate-700">
                    Shipping Method *
                  </label>
                  <button
                    type="button"
                    onClick={() => setManageShippingOpen(true)}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-[#711612] hover:underline"
                  >
                    <Settings2 className="w-3 h-3" />
                    <span>Manage</span>
                  </button>
                </div>
                <select
                  id="edit-shipping-method"
                  required
                  value={formData.shippingMethod}
                  onChange={e => setFormData({ ...formData, shippingMethod: e.target.value })}
                  className="w-full text-sm border border-slate-300 rounded-md py-2 px-3 focus:border-[#711612] bg-white shadow-sm font-medium text-slate-800"
                >
                  <option value="">Select Shipping Method</option>
                  {formData.shippingMethod &&
                    !shippingMethods.some(m => m.toLowerCase() === formData.shippingMethod.toLowerCase()) && (
                      <option value={formData.shippingMethod}>
                        {formData.shippingMethod} (archived)
                      </option>
                    )}
                  {shippingMethods.map((method) => (
                    <option key={method} value={method}>
                      {method}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-1">
                <label className="block text-xs font-bold text-slate-700 mb-1">Estimated Delivery Date *</label>
                <input
                  type="date"
                  required
                  value={formData.estimatedDelivery}
                  onChange={e => setFormData({ ...formData, estimatedDelivery: e.target.value })}
                  className="w-full text-sm border border-slate-300 rounded-md py-2 px-3 focus:border-[#711612] shadow-sm bg-white font-medium text-slate-800"
                />
              </div>

              <div className="sm:col-span-2">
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

              <div className="sm:col-span-3">
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="edit-customer-note" className="text-xs font-bold text-slate-700 inline-flex items-center gap-1.5">
                    <MessageSquare className="w-3.5 h-3.5 text-sky-600" />
                    <span>Customer Note</span>
                  </label>
                </div>
                <textarea
                  id="edit-customer-note"
                  rows={2}
                  value={formData.customerNote}
                  onChange={e => setFormData({ ...formData, customerNote: e.target.value })}
                  placeholder="Notes about the customer or order..."
                  className="w-full text-sm border border-slate-300 rounded-md py-2 px-3 focus:border-[#711612] bg-white shadow-sm"
                />
              </div>

              <div className="sm:col-span-3">
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="edit-internal-note" className="text-xs font-bold text-slate-700 inline-flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 text-[#711612]" />
                    <span>Internal Note</span>
                  </label>
                  <span className="text-[10px] font-semibold text-[#711612] bg-amber-50 border border-[#D4AF37]/50 px-2 py-0.5 rounded-full">
                    Admin & Staff Only — Hidden from Customers
                  </span>
                </div>
                <textarea
                  id="edit-internal-note"
                  rows={2}
                  value={formData.internalNote}
                  onChange={e => setFormData({ ...formData, internalNote: e.target.value })}
                  placeholder="Private internal notes for admin and staff only..."
                  className="w-full text-sm border border-amber-300/80 rounded-md py-2 px-3 focus:border-[#711612] bg-amber-50/20 shadow-sm"
                />
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || photoBlocked}
              title={photoBlocked ? 'Wait until the product photo is ready' : undefined}
              className="px-5 py-2 bg-[#711612] hover:bg-[#57100d] text-white font-bold text-xs rounded-md shadow flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {saving ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span>Save Changes</span>
            </button>
          </div>
        </form>
      </div>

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
    </div>
  );
};
