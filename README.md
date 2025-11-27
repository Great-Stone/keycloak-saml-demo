# Keycloak SAML 2.0 Demo

This demo is a complete, executable example for validating SAML 2.0 authentication implementation using Keycloak.

## 📋 Table of Contents

- [Overview](#overview)
- [Quick Start](#quick-start)
- [Architecture](#architecture)
- [Testing](#testing)
- [Troubleshooting](#troubleshooting)

## Overview

This demo includes:

- **Keycloak Server**: Acts as SAML Identity Provider (IdP)
- **Node.js Express Client App**: SAML Service Provider (SP) application
- **Automated Setup**: Automatic creation of Realm, SAML Client, and test user
- **Docker Compose**: Run all services at once

### ⚠️ Important Notes

- **Signature Validation Disabled**: This demo disables SAML signature validation for demonstration purposes. See [SAML Signature Configuration](#-important-saml-signature-configuration) section for details.
- **Manual Configuration Required**: After running the setup script, you must manually configure "Client Signature Required" to OFF in Keycloak Admin Console (Keys tab).
- **Production Use**: This configuration is **NOT recommended for production**. Enable signature validation and follow security best practices for production deployments.

## Demo Screenshots

### Demo Animation

![Demo Animation](screenshots/demo.gif)

## Quick Start

### 1. Start Services

```bash
# Start all services (Keycloak + Client App)
docker compose up -d

# Wait for Keycloak to fully start (approximately 30-60 seconds)
# Check logs: docker compose logs -f keycloak
```

### 2. Setup Keycloak

Wait for Keycloak to fully start, then run the setup script:

```bash
# Grant execute permission (if needed)
chmod +x setup-keycloak.sh

# Run Keycloak setup
./setup-keycloak.sh
```

**Windows/WSL:**
```bash
wsl bash setup-keycloak.sh
```

This script automatically creates:
- Realm: `myrealm`
- SAML Client: `myapp-saml`
- Test user: `testuser` (password: `test123`)

### 3. Manual Configuration (Required)

After running the setup script, you **must** manually configure in Keycloak Admin Console:

1. Access http://localhost:8080 → Login (admin/admin)
2. Select Realm `myrealm`
3. Clients → Select `myapp-saml`
4. Go to **Keys** tab
5. Set **Client Signature Required** to **OFF**
6. Click **Save**

**Why this is required:**
- The `kcadm.sh` CLI cannot directly set this option
- If not set to OFF, you will see "Invalid Request" errors when attempting to log in

### 4. Access Application

- **Client App**: http://localhost:8081
- **Keycloak Admin Console**: http://localhost:8080 (admin/admin)

### 5. Test Login

1. Access http://localhost:8081
2. Click "Login" button
3. Enter credentials: `testuser` / `test123`
4. Verify user information is displayed after login

## Architecture

```mermaid
graph TB
    subgraph "Docker Network"
        KC[Keycloak Server<br/>:8080]
        APP[Client App<br/>:8081]
    end
    
    USER[User<br/>Browser]
    
    USER -->|1. Login Request| APP
    APP -->|2. SAML AuthnRequest| KC
    KC -->|3. Login Page| USER
    USER -->|4. Credentials| KC
    KC -->|5. SAML Response<br/>with Assertion| APP
    APP -->|6. User Info| USER
```

### SAML 2.0 Authentication Flow

```mermaid
sequenceDiagram
    participant User as User<br/>(Browser)
    participant SP as Service Provider<br/>(localhost:8081)
    participant IdP as Keycloak IdP<br/>(localhost:8080)

    User->>SP: 1. GET /myapp/saml/login
    SP->>SP: 2. Generate SAML AuthnRequest
    SP->>User: 3. Redirect to Keycloak<br/>(SAML AuthnRequest)
    User->>IdP: 4. POST /protocol/saml<br/>(SAML AuthnRequest)
    IdP->>User: 5. Display Login Page
    User->>IdP: 6. Submit Credentials
    IdP->>IdP: 7. Verify Authentication
    IdP->>User: 8. POST SAML Response<br/>(with Assertion)
    User->>SP: 9. POST /myapp/saml/acs<br/>(SAML Response)
    SP->>SP: 10. Parse SAML Assertion
    SP->>SP: 11. Extract User Info
    SP->>User: 12. Create Session and Display Home Page
```

## Testing

### Automated Testing

```bash
chmod +x test.sh
./test.sh
```

Test Items:
- ✅ Keycloak Health Check
- ✅ Client App Health Check
- ✅ Realm Configuration Verification
- ✅ SAML Metadata Verification
- ✅ SAML Client Configuration Verification

### Manual Testing

```bash
# Health Check
curl http://localhost:8081/health

# SAML Metadata
curl http://localhost:8080/realms/myrealm/protocol/saml/descriptor
```

## Troubleshooting

### Keycloak Not Starting

```bash
# Check logs
docker compose logs keycloak

# Restart
docker compose restart keycloak
```

### Client App Cannot Connect

```bash
# Check logs
docker compose logs client-app

# Restart
docker compose restart client-app
```

### "Invalid Request" Error

This usually means "Client Signature Required" is not set to OFF. Follow the manual configuration steps in [Quick Start](#3-manual-configuration-required).

### SAML Authentication Fails

1. **Verify Client Configuration** in Keycloak Admin Console:
   - Valid Redirect URIs: `http://localhost:8081/myapp/*`
   - Master SAML Processing URL: `http://localhost:8081/myapp/saml/acs`
   - Name ID Format: `email`

2. **Check Logs**:
   ```bash
   docker compose logs client-app
   docker compose logs keycloak | grep -i saml
   ```

### ⚠️ Important: SAML Signature Configuration

This demo is configured with **signature validation disabled** for demonstration purposes. In production environments, you should enable signature validation for security.

#### Current Configuration (Demo Mode)

- **Sign Documents**: OFF
- **Sign Assertions**: OFF
- **Client Signature Required**: OFF (must be set manually)

#### Production Recommendations

For production use:

1. **Enable Signature Validation**:
   - Set "Sign Documents" to ON
   - Set "Sign Assertions" to ON
   - Set "Client Signature Required" to ON (if client signing is required)

2. **Update Client Application**:
   - Remove the signature validation bypass code in `client-app/server.js`
   - Ensure `wantAssertionsSigned: true` and `wantMessageSigned: true` in SAML configuration
   - Implement proper certificate validation

3. **Security Best Practices**:
   - Use HTTPS for all SAML communications
   - Validate SAML assertion expiration times
   - Implement replay attack prevention (InResponseTo validation)
   - Use proper certificate management

## File Structure

```
saml-demo/
├── README.md                 # This file
├── docker-compose.yml        # Docker Compose configuration
├── setup-keycloak.sh        # Keycloak automated setup script
├── test.sh                   # Test script
└── client-app/              # Node.js Express SAML client app
    ├── Dockerfile
    ├── package.json
    ├── server.js            # Main server code
    └── .dockerignore
```

## Environment Variables

- `KEYCLOAK_ADMIN`: Keycloak admin username (default: `admin`)
- `KEYCLOAK_ADMIN_PASSWORD`: Keycloak admin password (default: `admin`)
- `KEYCLOAK_URL`: Keycloak server URL (default: `http://keycloak:8080`)
- `KEYCLOAK_REALM`: Realm name (default: `myrealm`)
- `KEYCLOAK_CLIENT_ID`: Client ID (default: `myapp-saml`)
- `PORT`: Client app port (default: `8081`)

## Cleanup

```bash
# Stop and remove containers
docker compose down

# Also remove volumes
docker compose down -v
```

## References

- [Keycloak Official Documentation](https://www.keycloak.org/documentation)
- [Keycloak SAML Documentation](https://www.keycloak.org/docs/latest/securing_apps/#_saml_adapter)
- [OAuth 2.0, OIDC, SAML Comparison Document](../../../../docs/06-etc/infomation/oidc-saml-oauth.html)
- [Keycloak SAML Demo Document](../../../../docs/05-Software/Keycloak/saml-demo.html)
- [GitHub Repository](https://github.com/great-stone/keycloak-saml-demo)

## License

MIT
