import { useEffect } from 'react';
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

// Admin & Tracking pages
import { AdminLogin } from './pages/AdminLogin';
import { AdminDashboard } from './pages/AdminDashboard';
import { AdminOrders } from './pages/AdminOrders';
import { AdminAddOrder } from './pages/AdminAddOrder';
import { AdminTracking } from './pages/AdminTracking';
import { AdminCustomers } from './pages/AdminCustomers';
import { AdminLinkRequests } from './pages/AdminLinkRequests';
import { AddCustomerPage } from './pages/AddCustomerPage';
import { AdminSettings } from './pages/AdminSettings';
import { RequireAdmin } from './components/AdminLayout';
import { AdminWebsiteContent } from './pages/AdminWebsiteContent';
import { PublicTrackingPage } from './pages/PublicTrackingPage';

import { CustomerAuthPage } from './pages/CustomerAuthPage';
import { UserAccountPage } from './pages/UserAccountPage';
// New 3D landing page at /new (behind the newLandingPage switch; the page itself is lazy-loaded)
import { NewLandingRoute } from './pages/NewLandingRoute';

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
        <Routes>
          {/* Admin Dashboard Routes */}
          <Route path="/admin/login" element={<AdminLogin />} />
          <Route path="/admin" element={<RequireAdmin><AdminDashboard /></RequireAdmin>} />
          <Route path="/admin/orders" element={<RequireAdmin><AdminOrders /></RequireAdmin>} />
          <Route path="/admin/add-order" element={<RequireAdmin><AdminAddOrder /></RequireAdmin>} />
          <Route path="/admin/tracking" element={<RequireAdmin><AdminTracking /></RequireAdmin>} />
          <Route path="/admin/customers" element={<RequireAdmin><AdminCustomers /></RequireAdmin>} />
          <Route path="/admin/link-requests" element={<RequireAdmin><AdminLinkRequests /></RequireAdmin>} />
          <Route path="/admin/add-customer" element={<RequireAdmin><AddCustomerPage /></RequireAdmin>} />
          <Route path="/admin/website" element={<RequireAdmin><AdminWebsiteContent /></RequireAdmin>} />
          <Route path="/admin/website-content" element={<RequireAdmin><AdminWebsiteContent /></RequireAdmin>} />
          <Route path="/admin/settings" element={<RequireAdmin><AdminSettings /></RequireAdmin>} />

          {/* Public Customer Tracking Route */}
          <Route path="/track" element={<PublicTrackingPage />} />
          <Route path="/tracking" element={<PublicTrackingPage />} />
        </Routes>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-bg">
      <ScrollToTop />
      <Header />

      <main className="flex-grow">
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
