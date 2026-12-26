import { lazy, Suspense } from "react";
import { Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";

import { ProtectedRoute } from "./components/ProtectedRoute";
import { LoginPage } from "./pages/LoginPage";

const WorkspaceLayout = lazy(() => import("./layouts/WorkspaceLayout").then(module => ({ default: module.WorkspaceLayout })));
const AppHomePage = lazy(() => import("./pages/AppHomePage").then(module => ({ default: module.AppHomePage })));
const LandingPage = lazy(() => import("./pages/LandingPage").then(module => ({ default: module.LandingPage })));
const OverviewPage = lazy(() => import("./pages/OverviewPage").then(module => ({ default: module.OverviewPage })));
const SchedulePage = lazy(() => import("./pages/SchedulePage").then(module => ({ default: module.SchedulePage })));
const ResourcesPage = lazy(() => import("./pages/ResourcesPage").then(module => ({ default: module.ResourcesPage })));
const IncidentsPage = lazy(() => import("./pages/IncidentsPage").then(module => ({ default: module.IncidentsPage })));
const WhatIfPage = lazy(() => import("./pages/WhatIfPage").then(module => ({ default: module.WhatIfPage })));
const HistoryPage = lazy(() => import("./pages/HistoryPage").then(module => ({ default: module.HistoryPage })));
const SettingsPage = lazy(() => import("./pages/SettingsPage").then(module => ({ default: module.SettingsPage })));
const CreateEventPage = lazy(() => import("./pages/CreateEventPage").then(module => ({ default: module.CreateEventPage })));
function LegacyEvent() {
  const { pathname, search } = useLocation();
  return <Navigate replace to={pathname.replace(/^\/app/, "") + search} />;
}

function LegacyOptions() {
  const { eventId } = useParams();
  const { search } = useLocation();
  const incident = new URLSearchParams(search).get("incident");
  return <Navigate replace to={`/events/${eventId}/incidents${incident ? `/${encodeURIComponent(incident)}/plans` : ""}`} />;
}

export function App() {
  return <Suspense fallback={<p className="sr-only" role="status">Loading screen…</p>}><Routes>
    <Route path="/" element={<LandingPage />} />
    <Route path="/login" element={<LoginPage />} />
    <Route path="/register" element={<LoginPage />} />
    <Route path="/app" element={<Navigate to="/events" replace />} />
    <Route path="/app/events/*" element={<LegacyEvent />} />
    <Route path="/events" element={<ProtectedRoute><AppHomePage /></ProtectedRoute>} />
    <Route path="/events/new" element={<ProtectedRoute managerOnly><CreateEventPage /></ProtectedRoute>} />
    <Route path="/events/:eventId" element={<ProtectedRoute><WorkspaceLayout /></ProtectedRoute>}>
      <Route index element={<Navigate to="overview" replace />} />
      <Route path="overview" element={<OverviewPage />} />
      <Route path="schedule" element={<SchedulePage />} />
      <Route path="resources" element={<ResourcesPage />} />
      <Route path="incidents" element={<IncidentsPage />} />
      <Route path="incidents/report" element={<IncidentsPage />} />
      <Route path="incidents/:incidentId" element={<IncidentsPage />} />
      <Route path="incidents/:incidentId/plans" element={<IncidentsPage />} />
      <Route path="options" element={<LegacyOptions />} />
      <Route path="what-if" element={<Navigate to="../simulations" replace />} />
      <Route path="simulations" element={<WhatIfPage />} />
      <Route path="history" element={<HistoryPage />} />
      <Route path="settings" element={<SettingsPage />} />
    </Route>
    <Route path="*" element={<Navigate to="/" replace />} />
  </Routes></Suspense>;
}
