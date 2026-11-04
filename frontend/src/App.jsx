import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider } from './pages/auth/AuthContext.jsx'
import LoginScreen from './pages/auth/LoginScreen.jsx'
import LawRulesScreen from './pages/laws/LawRulesScreen.jsx'
import ProcessingScreen from './pages/processing/ProcessingScreen.jsx'
import StoredScreen from './pages/stored/StoredScreen.jsx'
import UploadScreen from './pages/upload/UploadScreen.jsx'
import ClientInfoScreen from './pages/client-info/ClientInfoScreen.jsx'
import ApplicationsScreen from './pages/applications/ApplicationsScreen.jsx'
import DownloadScreen from './pages/download/DownloadScreen.jsx'
import { WorkflowProvider } from './state/WorkflowContext.jsx'

function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <WorkflowProvider>
          <Routes>
            <Route path="/login" element={<LoginScreen />} />
            <Route path="/processing" element={<ProcessingScreen />} />
            <Route path="/stored" element={<StoredScreen />} />
            <Route path="/laws" element={<LawRulesScreen />} />
            <Route path="/upload" element={<UploadScreen />} />
            <Route path="/client-info" element={<ClientInfoScreen />} />
            <Route path="/applications" element={<ApplicationsScreen />} />
            <Route path="/download" element={<DownloadScreen />} />
            <Route path="*" element={<Navigate to="/login" replace />} />
          </Routes>
        </WorkflowProvider>
        <Routes>
          <Route path="/login" element={<LoginScreen />} />
          <Route path="/processing" element={<ProcessingScreen />} />
          <Route path="/stored" element={<StoredScreen />} />
          <Route path="/laws" element={<LawRulesScreen />} />
          <Route path="/upload" element={<UploadScreen />} />
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  )
}

export default App
