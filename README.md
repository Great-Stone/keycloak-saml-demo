# Keycloak SAML 2.0 Demo

This demo is a complete, executable example for validating SAML 2.0 authentication implementation using Keycloak.

## 📋 Table of Contents

- [Overview](#overview)
- [Architecture](#architecture)
- [Prerequisites](#prerequisites)
- [Quick Start](#quick-start)
- [Flow Diagram](#flow-diagram)
- [Testing](#testing)
- [Troubleshooting](#troubleshooting)

## Overview

This demo includes:

- **Keycloak Server**: Acts as SAML Identity Provider (IdP)
- **Node.js Express Client App**: SAML Service Provider (SP) application
- **Automated Setup**: Automatic creation of Realm, SAML Client, and test user
- **Docker Compose**: Run all services at once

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

## Prerequisites

- **Docker** and **Docker Compose** (WSL Docker environment supported)
- **Bash** (for script execution)
- **curl** (for testing, optional)

### WSL Docker Verification

```bash
# Verify Docker is running properly
docker --version
docker-compose --version

# Check Docker service status (WSL)
sudo service docker status
```

## Quick Start

### 1. Start Full Stack

```bash
# Start all services (Keycloak + Client App)
docker-compose up -d

# Check logs
docker-compose logs -f
```

### 2. Keycloak Setup

Wait for Keycloak to fully start (approximately 30-60 seconds), then run the setup script:

**WSL/Linux Environment:**
```bash
# Grant execute permission to script
chmod +x setup-keycloak.sh

# Run Keycloak setup
./setup-keycloak.sh
```

**Windows PowerShell Environment:**
```powershell
# Run via WSL
wsl bash setup-keycloak.sh

# Or run directly with bash (Git Bash, etc.)
bash setup-keycloak.sh
```

This script automatically creates:
- Realm: `myrealm`
- SAML Client: `myapp-saml`
- Test user: `testuser` (password: `test123`)

### 3. Access Application

Access the following URLs in your browser:

- **Client App**: http://localhost:8081
- **Keycloak Admin Console**: http://localhost:8080
  - Username: `admin`
  - Password: `admin`

### 4. Run Tests

**WSL/Linux Environment:**
```bash
# Run test script
chmod +x test.sh
./test.sh
```

**Windows PowerShell Environment:**
```powershell
# Run via WSL
wsl bash test.sh

# Or run directly with bash
bash test.sh
```

### 5. Verification Steps

Follow these steps to verify the demo:

```bash
# 1. Navigate to directory in WSL
cd /mnt/d/workspaces/docmoa/test_field/Keycloak/saml-demo

# 2. Start services
docker compose up -d

# 3. Wait for Keycloak to fully start (approximately 30-60 seconds)
# Check logs: docker compose logs -f keycloak

# 4. Setup Keycloak (Create Realm, SAML Client, User)
bash setup-keycloak.sh

# 5. Restart Client App (after Realm is created)
docker compose restart client-app

# 6. Run test script
bash test.sh

# 7. Check in browser
# http://localhost:8081
```

### Expected Results

You should see the following results:

- ✅ Keycloak server: http://localhost:8080 (running normally)
- ✅ Client App: http://localhost:8081 (running normally)
- ✅ Realm `myrealm` created successfully
- ✅ SAML Client `myapp-saml` created successfully
- ✅ Test user `testuser` created successfully

**Test User Information:**
- Username: `testuser`
- Password: `test123`

## Flow Diagram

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
    SP->>SP: 10. Verify SAML Assertion
    SP->>SP: 11. Extract User Info
    SP->>User: 12. Create Session and Display Home Page
```

### Detailed Step Description

1. **User Login Request**: User accesses the `/myapp/saml/login` endpoint of the client app
2. **SAML AuthnRequest Generation**: Service Provider generates SAML Authentication Request
3. **Redirect to Keycloak**: Service Provider redirects user to Keycloak with SAML AuthnRequest
4. **Keycloak Authentication Page**: User enters credentials on Keycloak login page
5. **Authentication Processing**: Keycloak verifies user credentials
6. **SAML Response Generation**: Keycloak generates SAML Response with signed Assertion
7. **Assertion Delivery**: SAML Response is POSTed back to Service Provider's Assertion Consumer Service (ACS)
8. **Assertion Verification**: Service Provider verifies SAML Assertion signature and extracts user information
9. **Session Creation**: Store user information in session and display home page

## Testing

### Automated Testing

```bash
# Run test script
./test.sh
```

Test Items:
- ✅ Keycloak Health Check
- ✅ Client App Health Check
- ✅ Realm Configuration Verification
- ✅ SAML Metadata Verification
- ✅ SAML Client Configuration Verification

**Example Test Script Output:**

```bash
==========================================
Keycloak SAML 2.0 Demo Test
==========================================

1. Keycloak Health Check...
   ✓ Keycloak server is running normally.

2. Client App Health Check...
   ✓ Client app is running normally.
   Response: {"status":"ok","saml_initialized":true,"timestamp":"2025-11-27T..."}

3. Realm Verification...
   ✓ Realm 'myrealm' is configured correctly.
   Issuer: http://localhost:8080/realms/myrealm

4. SAML Metadata Verification...
   ✓ SAML metadata can be retrieved successfully.
   Entity ID: http://localhost:8080/realms/myrealm

5. Client Verification...
   ✓ SAML configuration is complete.

==========================================
All tests passed!
==========================================
```

### Manual Testing

1. **Browser Testing**:
   - Access http://localhost:8081
   - Click "Login" button
   - Enter the following information on Keycloak login page:
     - Username: `testuser`
     - Password: `test123`
   - After successful login, verify user information

2. **API Testing**:
   ```bash
   # Health Check
   curl http://localhost:8081/health
   
   # Keycloak Realm Verification
   curl http://localhost:8080/realms/myrealm/.well-known/openid-configuration
   
   # SAML Metadata
   curl http://localhost:8080/realms/myrealm/protocol/saml/descriptor
   ```

**Example Health Check API Response:**

```json
{
  "status": "ok",
  "saml_initialized": true,
  "timestamp": "2025-11-27T12:00:00.000Z"
}
```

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

### Docker Compose Environment Variables

- `KEYCLOAK_ADMIN`: Keycloak administrator username (default: `admin`)
- `KEYCLOAK_ADMIN_PASSWORD`: Keycloak administrator password (default: `admin`)

### Client App Environment Variables

- `KEYCLOAK_URL`: Keycloak server URL (default: `http://keycloak:8080`)
- `KEYCLOAK_REALM`: Realm name (default: `myrealm`)
- `KEYCLOAK_CLIENT_ID`: Client ID (default: `myapp-saml`)
- `PORT`: Client app port (default: `8081`)

## Troubleshooting

### Keycloak Not Starting

```bash
# Check Keycloak logs
docker-compose logs keycloak

# Restart Keycloak container
docker-compose restart keycloak
```

### Client App Cannot Connect to Keycloak

```bash
# Check network
docker network ls
docker network inspect saml-demo_keycloak-network

# Check client app logs
docker-compose logs client-app
```

### Realm or SAML Client Not Created

```bash
# Wait for Keycloak to fully start (maximum 120 seconds)
# setup-keycloak.sh script waits automatically, but you can verify manually:

curl -f http://localhost:8080/realms/master/.well-known/openid-configuration

# Re-run setup script when ready
bash setup-keycloak.sh
```

### SAML Assertion Verification Failed

If SAML authentication fails, check:

1. **SAML Metadata**: Ensure Keycloak SAML metadata is accessible
   ```bash
   curl http://localhost:8080/realms/myrealm/protocol/saml/descriptor
   ```

2. **Client Configuration**: Verify SAML client settings in Keycloak Admin Console
   - Redirect URIs: `http://localhost:8081/myapp/*`
   - Name ID Format: `email`
   - Assertion Signer: `KEYCLOAK`

3. **Application Logs**: Check client app logs for SAML errors
   ```bash
   docker-compose logs client-app
   ```

### Known Issues and Solutions

This demo discovered and resolved the following issues during verification:

1. **Health Check Endpoint Issue**
   - Keycloak 26.x returns 404 for `/health/ready` endpoint
   - Solution: Use `/realms/master/.well-known/openid-configuration`

2. **Docker Compose Configuration**
   - `version: '3.8'` attribute causes obsolete warning
   - Solution: Remove version attribute (latest Docker Compose doesn't require version)

3. **Client App Initialization Timing**
   - Client-app starts before Keycloak is fully ready, causing connection failure
   - Solution: Added retry logic (maximum 30 attempts, 2-second intervals)

4. **SAML Metadata Parsing**
   - SAML metadata XML parsing requires proper handling
   - Solution: Implemented XML parsing for SSO URL and certificate extraction

### Port Conflicts

If other applications are using ports 8080 or 8081:

```yaml
# Change ports in docker-compose.yml
ports:
  - "8081:8080"  # Keycloak
  - "8082:8081"  # Client App
```

And modify `KEYCLOAK_URL` environment variable in `setup-keycloak.sh`:

```bash
KEYCLOAK_URL=http://localhost:8081 ./setup-keycloak.sh
```

## Cleanup

To clean up all containers and resources:

```bash
# Stop and remove containers
docker-compose down

# Also remove volumes
docker-compose down -v
```

## References

- [Keycloak Official Documentation](https://www.keycloak.org/documentation)
- [Keycloak SAML Documentation](https://www.keycloak.org/docs/latest/securing_apps/#_saml_adapter)
- [OAuth 2.0, OIDC, SAML Comparison Document](../../../../docs/06-etc/infomation/oidc-saml-oauth.html)
- [Keycloak SAML Demo Document](../../../../docs/05-Software/Keycloak/saml-demo.html)
- [GitHub Repository](https://github.com/great-stone/keycloak-saml-demo)

## License

MIT

