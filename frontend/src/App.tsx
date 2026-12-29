import { Suspense, lazy, useEffect } from 'react';
import { Routes, Route, useLocation } from 'react-router-dom';
import Header from './components/Header';
import Footer from './components/Footer';
import HomePage from './pages/HomePage';
import AboutPage from './pages/AboutPage';
import ServicesPage from './pages/ServicesPage';
import OffersPage from './pages/OffersPage';
import ContactPage from './pages/ContactPage';
import ProductsPage from './pages/ProductsPage';
import { LanguageProvider } from './context/LanguageContext';
import { AuthProvider } from './context/AuthContext';
import { SettingsProvider } from './context/SettingsContext';
import { FeatureFlagsProvider } from './context/FeatureFlagsContext';
import { NavigationGuardProvider } from './context/NavigationGuardContext';

// Admin, tracking and account pages are their own chunks: visitors of the public pages and of
// /new do not download or run the admin code.
const AdminLogin = lazy(() => import('./pages/AdminLogin').then((m) => ({ default: m.AdminLogin })));
const AdminDashboard = lazy(() => import('./pages/AdminDashboard').then((m) => ({ default: m.AdminDashboard })));
const AdminOrders = lazy(() => import('./pages/AdminOrders').then((m) => ({ default: m.AdminOrders })));
const AdminAddOrder = lazy(() => import('./pages/AdminAddOrder').then((m) => ({ default: m.AdminAddOrder })));
const AdminTracking = lazy(() => import('./pages/AdminTracking').then((m) => ({ default: m.AdminTracking })));
const AdminInvoices = lazy(() => import('./pages/AdminInvoices').then((m) => ({ default: m.AdminInvoices })));
const AdminCustomers = lazy(() => import('./pages/AdminCustomers').then((m) => ({ default: m.AdminCustomers })));
const AdminCustomerProfilePage = lazy(() => import('./pages/AdminCustomerProfilePage').then((m) => ({ default: m.AdminCustomerProfilePage })));
const AdminLinkRequests = lazy(() => import('./pages/AdminLinkRequests').then((m) => ({ default: m.AdminLinkRequests })));
const AddCustomerPage = lazy(() => import('./pages/AddCustomerPage').then((m) => ({ default: m.AddCustomerPage })));
const AdminDataExport = lazy(() => import('./pages/AdminDataExport').then((m) => ({ default: m.AdminDataExport })));
const AdminSettings = lazy(() => import('./pages/AdminSettings').then((m) => ({ default: m.AdminSettings })));
import { RequireAdmin, RequireAdminAccess } from './components/AdminLayout';
const AdminWebsiteContent = lazy(() => import('./pages/AdminWebsiteContent').then((m) => ({ default: m.AdminWebsiteContent })));
const PublicTrackingPage = lazy(() => import('./pages/PublicTrackingPage').then((m) => ({ default: m.PublicTrackingPage })));
const MembersPage = lazy(() => import('./pages/MembersPage').then((m) => ({ default: m.MembersPage })));
const MemberOrderDetailsPage = lazy(() => import('./pages/MemberOrderDetailsPage').then((m) => ({ default: m.MemberOrderDetailsPage })));
const AdminStaffManagement = lazy(() => import('./pages/AdminStaffManagement').then((m) => ({ default: m.AdminStaffManagement })));
const AdminStaffHome = lazy(() => import('./pages/AdminStaffHome').then((m) => ({ default: m.AdminStaffHome })));

const CustomerAuthPage = lazy(() => import('./pages/CustomerAuthPage').then((m) => ({ default: m.CustomerAuthPage })));
const UserAccountPage = lazy(() => import('./pages/UserAccountPage').then((m) => ({ default: m.UserAccountPage })));
// New 3D landing page at /new (behind the newLandingPage switch; the page itself is lazy-loaded)
import { NewLandingRoute } from './pages/NewLandingRoute';

// Shown for the moment a lazy page chunk is loading (keeps the page height, no layout jump)
function PageLoader() {
  return (
    <div role="status" aria-label="Loading" className="flex min-h-[60vh] w-full items-center justify-center">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-black/10 border-t-[#711612]" />
    </div>
  );
}

// Scroll to top on route change
function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

function MainLayout() {
  const location = useLocation();
  const isAdminOrTrackRoute =
    location.pathname.startsWith('/admin') ||
    location.pathname.startsWith('/track');

  // The new landing page is full screen: it brings its own header and footer
  if (location.pathname.replace(/\/+$/, '') === '/new') {
    return (
      <div className="min-h-screen w-full">
        <ScrollToTop />
        <Routes>
          <Route path="/new" element={<NewLandingRoute />} />
        </Routes>
      </div>
    );
  }

  if (isAdminOrTrackRoute) {
    return (
      <div className="min-h-screen w-full">
        <ScrollToTop />
        <Suspense fallback={<PageLoader />}>
        <Routes>
          {/* Admin Dashboard Routes */}
          <Route path="/admin/login" element={<AdminLogin />} />
          <Route path="/admin/staff-home" element={<RequireAdminAccess><AdminStaffHome mode="workspace" /></RequireAdminAccess>} />
          <Route path="/admin/my-tasks" element={<RequireAdminAccess permissions={['tasks.view', 'tasks.manage']}><AdminStaffHome mode="tasks" /></RequireAdminAccess>} />
          <Route path="/admin" element={<RequireAdminAccess permissions={['dashboard.view']}><AdminDashboard /></RequireAdminAccess>} />
          <Route path="/admin/orders" element={<RequireAdminAccess permissions={['orders.view', 'orders.create', 'orders.edit', 'orders.status']}><AdminOrders /></RequireAdminAccess>} />
          <Route path="/admin/orders/:orderId/edit" element={<RequireAdminAccess permissions={['orders.edit']}><AdminAddOrder /></RequireAdminAccess>} />
          <Route path="/admin/add-order" element={<RequireAdminAccess permissions={['orders.create']}><AdminAddOrder /></RequireAdminAccess>} />
          <Route path="/admin/tracking" element={<RequireAdminAccess permissions={['tracking.view', 'tracking.update']}><AdminTracking /></RequireAdminAccess>} />
          <Route path="/admin/invoices" element={<RequireAdminAccess permissions={['invoices.view', 'invoices.create', 'invoices.edit', 'invoices.export', 'payments.view', 'payments.record', 'payments.refund']}><AdminInvoices /></RequireAdminAccess>} />
          <Route path="/admin/customers" element={<RequireAdminAccess permissions={['customers.view', 'customers.create', 'customers.edit']}><AdminCustomers /></RequireAdminAccess>} />
          <Route path="/admin/customers/:customerId" element={<RequireAdminAccess permissions={['customers.view', 'customers.edit']}><AdminCustomerProfilePage /></RequireAdminAccess>} />
          <Route path="/admin/link-requests" element={<RequireAdmin><AdminLinkRequests /></RequireAdmin>} />
          <Route path="/admin/add-customer" element={<RequireAdminAccess permissions={['customers.create']}><AddCustomerPage /></RequireAdminAccess>} />
          <Route path="/admin/website" element={<RequireAdminAccess permissions={['website.view', 'website.edit']}><AdminWebsiteContent /></RequireAdminAccess>} />
          <Route path="/admin/website-content" element={<RequireAdminAccess permissions={['website.view', 'website.edit']}><AdminWebsiteContent /></RequireAdminAccess>} />
          <Route path="/admin/settings" element={<RequireAdmin><AdminSettings /></RequireAdmin>} />
          <Route path="/admin/data" element={<RequireAdminAccess permissions={['reports.view', 'reports.export']}><AdminDataExport /></RequireAdminAccess>} />
          <Route path="/admin/staff" element={<RequireAdmin><AdminStaffManagement /></RequireAdmin>} />

          {/* Members Management System Routes */}
          <Route path="/admin/members" element={<MembersPage />} />
          <Route path="/admin/members/dashboard" element={<MembersPage />} />
          <Route path="/admin/members/orders" element={<MembersPage />} />
          <Route path="/admin/members/orders/:orderId" element={<MemberOrderDetailsPage />} />
          <Route path="/admin/members/chat" element={<MembersPage />} />
          <Route path="/admin/members/settings" element={<MembersPage />} />

          {/* Public Customer Tracking Route */}
          <Route path="/track" element={<PublicTrackingPage />} />
          <Route path="/tracking" element={<PublicTrackingPage />} />
        </Routes>
        </Suspense>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-bg">
      <ScrollToTop />
      <Header />

      <main className="flex-grow">
        <Suspense fallback={<PageLoader />}>
        <Routes>
          {/* Public Website Routes */}
          <Route path="/" element={<HomePage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/services" element={<ServicesPage />} />
          <Route path="/offers" element={<OffersPage />} />
          <Route path="/products" element={<ProductsPage />} />
          <Route path="/contact" element={<ContactPage />} />

          {/* Customer Auth & Account Routes */}
          <Route path="/login" element={<CustomerAuthPage />} />
          <Route path="/register" element={<CustomerAuthPage />} />
          <Route path="/auth" element={<CustomerAuthPage />} />
          <Route path="/account" element={<UserAccountPage />} />
          <Route path="/profile" element={<UserAccountPage />} />

          {/* Catch-all fallback */}
          <Route path="*" element={<HomePage />} />
        </Routes>
        </Suspense>
      </main>

      <Footer />
    </div>
  );
}

function App() {
  return (
    <AuthProvider>
      <FeatureFlagsProvider>
      <SettingsProvider>
        <LanguageProvider>
          <NavigationGuardProvider>
            <MainLayout />
          </NavigationGuardProvider>
        </LanguageProvider>
      </SettingsProvider>
      </FeatureFlagsProvider>
    </AuthProvider>
  );
}

export default App;
