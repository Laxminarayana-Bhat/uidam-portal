/********************************************************************************
* Copyright (c) 2025 Harman International
*
* <p>Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
* <p>http://www.apache.org/licenses/LICENSE-2.0  
*
* <p> Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*
* <p>SPDX-License-Identifier: Apache-2.0
********************************************************************************/
import React, { useEffect, useState } from 'react';
import {
  Box,
  Typography,
  Button,
  Alert,
  Card,
  CardContent,
  CircularProgress,
  TextField,
} from '@mui/material';
import {
  Login as LoginIcon,
} from '@mui/icons-material';
import { useDispatch, useSelector } from 'react-redux';
import { useNavigate, useParams } from 'react-router-dom';
import { RootState } from '@store/index';
import { loginStart, loginFailure, resetLoading } from '@store/slices/authSlice';
import { authService } from '@services/auth.service';
import { OAUTH_CONFIG } from '@config/app.config';

const TENANT_ID_STORAGE_KEY = 'uidam_tenant_id';

const Login: React.FC = () => {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { tenantId: tenantIdFromUrl } = useParams<{ tenantId: string }>();
  const { isLoading, error, isAuthenticated } = useSelector((state: RootState) => state.auth);

  // Reset stuck loading state when user navigates back from OAuth redirect
  useEffect(() => {
    dispatch(resetLoading());
  }, [dispatch]);
  const [tenantId, setTenantId] = useState<string>(
    tenantIdFromUrl?.toLowerCase()
    ?? localStorage.getItem(TENANT_ID_STORAGE_KEY)
    ?? ''
  );

  // Redirect to dashboard immediately if the user is already authenticated
  // (e.g. this tab was opened while another tab is already logged in)
  useEffect(() => {
    if (isAuthenticated) {
      const stored = localStorage.getItem(TENANT_ID_STORAGE_KEY) ?? '';
      navigate(stored ? `/uidam/${stored}/dashboard` : '/login', { replace: true });
    }
  }, [isAuthenticated, navigate]);

  // Cross-tab login sync: when another tab completes login and writes the
  // access token to localStorage, the browser fires a 'storage' event on
  // every OTHER tab. Redirect to dashboard so the user lands there directly.
  useEffect(() => {
    const handleStorageChange = (event: StorageEvent) => {
      if (
        event.storageArea === localStorage &&
        event.key === OAUTH_CONFIG.TOKEN_STORAGE_KEY &&
        event.newValue !== null
      ) {
        const stored = localStorage.getItem(TENANT_ID_STORAGE_KEY) ?? '';
        navigate(stored ? `/uidam/${stored}/dashboard` : '/login', { replace: true });
      }
    };
    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, [navigate]);

  const handleLogin = async () => {
    dispatch(loginStart());

    try {
      const tid = tenantId.trim().toLowerCase();
      // Validate tenant before committing to an OAuth redirect.
      // If the auth server returns TENANT_RESOLUTION_FAILED, an error is thrown
      // here and displayed on this page — the redirect never happens.
      await authService.validateTenant(tid);
      localStorage.setItem(TENANT_ID_STORAGE_KEY, tid);
      // Redirect to OAuth2 authorization server
      await authService.initiateLogin();
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Login failed';
      dispatch(loginFailure(errorMessage));
    }
  };

  // Check if user came back from OAuth2 flow with error
  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const error = urlParams.get('error');
    const errorDescription = urlParams.get('error_description');
    
    if (error) {
      dispatch(loginFailure(errorDescription ?? error));
    }
  }, [dispatch]);

  return (
    <Box
      sx={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
        padding: 2,
      }}
    >
      <Card sx={{ maxWidth: 500, width: '100%' }}>
        <CardContent sx={{ p: 4 }}>
          <Box textAlign="center" mb={3}>
            <Typography variant="h4" component="h1" gutterBottom fontWeight={600}>
              UIDAM Admin Portal
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Secure access via UIDAM Authorization Server
            </Typography>
          </Box>

          {error && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {error}
            </Alert>
          )}

          <TextField
            fullWidth
            label="Tenant ID"
            placeholder="e.g. SDP, ECSP"
            value={tenantId}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setTenantId(e.target.value)}
            sx={{ mb: 3 }}
            inputProps={{ 'aria-label': 'Tenant ID' }}
          />

          <Box textAlign="center">
            <Typography variant="body1" color="text.secondary" paragraph>
              Click the button below to sign in through the UIDAM Authorization Server.
              You will be redirected to enter your credentials securely.
            </Typography>

            <Button
              variant="contained"
              size="large"
              onClick={handleLogin}
              disabled={isLoading || !tenantId.trim()}
              startIcon={isLoading ? <CircularProgress size={20} /> : <LoginIcon />}
              sx={{ mt: 2, py: 1.5, px: 4 }}
            >
              {isLoading ? 'Redirecting...' : 'Sign In with UIDAM'}
            </Button>
          </Box>
        </CardContent>
      </Card>
    </Box>
  );
};

export default Login;
