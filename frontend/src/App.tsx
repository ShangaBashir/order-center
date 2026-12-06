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
import { NavigationGuardProvider } from './context/NavigationGuardContext';

// Admin & Tracking pages
import { AdminLogin } from './pages/AdminLogin';
import { AdminDashboard } from './pages/AdminDashboard';
import { AdminOrders } from './pages/AdminOrders';
import { AdminAddOrder } from './pages/AdminAddOrder';
import { AdminTracking } from './pages/AdminTracking';
import { AdminCustomers } from './pages/AdminCustomers';
import { AddCustomerPage } from './pages/AddCustomerPage';
import { AdminSettings } from './pages/AdminSettings';
import { AdminWebsiteContent } from './pages/AdminWebsiteContent';
import { MembersPage } from './pages/MembersPage';
import { PublicTrackingPage } from './pages/PublicTrackingPage';

import { CustomerAuthPage } from './pages/CustomerAuthPage';
import { UserAccountPage } from './pages/UserAccountPage';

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

  if (isAdminOrTrackRoute) {
    return (
      <div className="min-h-screen w-full">
        <ScrollToTop />
        <Routes>
          {/* Admin Dashboard Routes */}
          <Route path="/admin/login" element={<AdminLogin />} />
          <Route path="/admin" element={<AdminDashboard />} />
          <Route path="/admin/orders" element={<AdminOrders />} />
          <Route path="/admin/add-order" element={<AdminAddOrder />} />
          <Route path="/admin/tracking" element={<AdminTracking />} />
          <Route path="/admin/customers" element={<AdminCustomers />} />
          <Route path="/admin/add-customer" element={<AddCustomerPage />} />
          <Route path="/admin/website" element={<AdminWebsiteContent />} />
          <Route path="/admin/website-content" element={<AdminWebsiteContent />} />
          <Route path="/admin/settings" element={<AdminSettings />} />

          {/* Members Management System Routes */}
          <Route path="/admin/members" element={<MembersPage />} />
          <Route path="/admin/members/dashboard" element={<MembersPage />} />
          <Route path="/admin/members/orders" element={<MembersPage />} />
          <Route path="/admin/members/chat" element={<MembersPage />} />
          <Route path="/admin/members/settings" element={<MembersPage />} />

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
      <SettingsProvider>
        <LanguageProvider>
          <NavigationGuardProvider>
            <MainLayout />
          </NavigationGuardProvider>
        </LanguageProvider>
      </SettingsProvider>
    </AuthProvider>
  );
}

export default App;
