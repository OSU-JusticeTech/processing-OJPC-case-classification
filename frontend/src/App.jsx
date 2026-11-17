import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider, useAuth } from './pages/auth/AuthContext.jsx'
import LoginScreen, { AuthCallback, AccessRestricted } from './pages/auth/LoginScreen.jsx'
import RequireAuth from './pages/auth/RequireAuth.jsx'
import LawRulesScreen from './pages/laws/LawRulesScreen.jsx'
import ProcessingScreen from './pages/processing/ProcessingScreen.jsx'
import StoredScreen from './pages/stored/StoredScreen.jsx'
import UploadScreen from './pages/upload/UploadScreen.jsx'
import ClientInfoScreen from './pages/client-info/ClientInfoScreen.jsx'
import ApplicationsScreen from './pages/applications/ApplicationsScreen.jsx'
import DownloadScreen from './pages/download/DownloadScreen.jsx'
import { WorkflowProvider } from './state/WorkflowContext.jsx'

export function ApplicationRoutes() {
  const { epoch, mode } = useAuth()
  return <>
    {mode === 'dev' && <div className="local-development-banner" role="status">Local development — synthetic data only</div>}
    <WorkflowProvider key={epoch}>
    <Routes>
      <Route path="/login" element={<LoginScreen />} />
      <Route path="/auth/callback" element={<AuthCallback />} />
      <Route path="/access-restricted" element={<AccessRestricted />} />
      <Route element={<RequireAuth service="processing" />}>
        <Route path="/processing" element={<ProcessingScreen />} />
        <Route path="/stored" element={<StoredScreen />} />
        <Route path="/laws" element={<LawRulesScreen />} />
      </Route>
      <Route element={<RequireAuth service="submission" />}>
        <Route path="/upload" element={<UploadScreen />} />
        <Route path="/client-info" element={<ClientInfoScreen />} />
        <Route path="/applications" element={<ApplicationsScreen />} />
        <Route path="/download" element={<DownloadScreen />} />
      </Route>
      <Route path="*" element={<Navigate to="/login" replace />} />
    </Routes>
    </WorkflowProvider>
  </>
}

function App() {
  return <AuthProvider><BrowserRouter><ApplicationRoutes /></BrowserRouter></AuthProvider>
}

export default App
