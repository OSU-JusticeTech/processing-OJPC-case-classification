import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider } from './pages/auth/AuthContext.jsx'
import LoginScreen from './pages/auth/LoginScreen.jsx'
import LawRulesScreen from './pages/laws/LawRulesScreen.jsx'
import ProcessingScreen from './pages/processing/ProcessingScreen.jsx'
import StoredScreen from './pages/stored/StoredScreen.jsx'
import UploadScreen from './pages/upload/UploadScreen.jsx'

function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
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
