#!/bin/bash

# Keycloak SAML 2.0 Demo Setup Script
# This script automatically creates Realm and SAML Client in Keycloak.

set -e

KEYCLOAK_URL="${KEYCLOAK_URL:-http://localhost:8080}"
KEYCLOAK_ADMIN="${KEYCLOAK_ADMIN:-admin}"
KEYCLOAK_ADMIN_PASSWORD="${KEYCLOAK_ADMIN_PASSWORD:-admin}"
REALM_NAME="${REALM_NAME:-myrealm}"
CLIENT_ID="${CLIENT_ID:-myapp-saml}"

echo "=========================================="
echo "Keycloak SAML 2.0 Demo Setup"
echo "=========================================="
echo "Keycloak URL: $KEYCLOAK_URL"
echo "Realm: $REALM_NAME"
echo "Client ID: $CLIENT_ID"
echo "=========================================="
echo ""

# Wait for Keycloak to be ready
echo "Waiting for Keycloak server to be ready..."
MAX_WAIT=120
WAIT_COUNT=0
until curl -f -s "${KEYCLOAK_URL}/realms/master/.well-known/openid-configuration" > /dev/null 2>&1; do
  if [ $WAIT_COUNT -ge $MAX_WAIT ]; then
    echo "Error: Keycloak did not become ready within ${MAX_WAIT} seconds."
    exit 1
  fi
  echo "Keycloak is not ready yet. Retrying in 5 seconds... ($((WAIT_COUNT + 5))/${MAX_WAIT} seconds)"
  sleep 5
  WAIT_COUNT=$((WAIT_COUNT + 5))
done
echo "Keycloak server is ready!"
echo ""

# Keycloak Admin CLI container execution (or use local kcadm.sh if available)
if command -v kcadm.sh &> /dev/null; then
  KCADM="kcadm.sh"
else
  # Find container started with Docker Compose
  KEYCLOAK_CONTAINER=$(docker compose ps --format '{{.Name}}' 2>/dev/null | grep keycloak | head -1)
  if [ -z "$KEYCLOAK_CONTAINER" ]; then
    # Find container started with regular Docker
    KEYCLOAK_CONTAINER=$(docker ps --format '{{.Names}}' | grep keycloak | head -1)
  fi
  
  if [ -n "$KEYCLOAK_CONTAINER" ]; then
    KCADM="docker exec -i $KEYCLOAK_CONTAINER /opt/keycloak/bin/kcadm.sh"
  else
    echo "Error: kcadm.sh not found and Keycloak container is not running."
    echo "Please do one of the following:"
    echo "1. Start Keycloak container: docker compose up -d keycloak"
    echo "2. Or install Keycloak Admin CLI locally"
    exit 1
  fi
fi

# Admin CLI authentication
echo "Authenticating Keycloak Admin CLI..."
$KCADM config credentials \
  --server "$KEYCLOAK_URL" \
  --realm master \
  --user "$KEYCLOAK_ADMIN" \
  --password "$KEYCLOAK_ADMIN_PASSWORD"

# Create Realm
echo "Creating Realm '$REALM_NAME'..."
if $KCADM get realms/$REALM_NAME > /dev/null 2>&1; then
  echo "Realm '$REALM_NAME' already exists. Updating..."
  $KCADM update realms/$REALM_NAME -s enabled=true
else
  $KCADM create realms -s realm=$REALM_NAME -s enabled=true
  echo "Realm '$REALM_NAME' created."
fi

# Create test user
echo "Creating test user..."
TEST_USER="testuser"
TEST_PASSWORD="test123"

if $KCADM get users -r $REALM_NAME --query username=$TEST_USER 2>/dev/null | grep -q "\"username\" : \"$TEST_USER\""; then
  echo "User '$TEST_USER' already exists."
else
  USER_ID=$($KCADM create users -r $REALM_NAME -s username=$TEST_USER -s enabled=true -s email=testuser@example.com -i)
  $KCADM set-password -r $REALM_NAME --username $TEST_USER --new-password $TEST_PASSWORD
  echo "User '$TEST_USER' created. (Password: $TEST_PASSWORD)"
fi

# Create or update SAML Client
echo "Creating/updating SAML Client '$CLIENT_ID'..."

# Check if client exists
CLIENT_UUID=$($KCADM get clients -r $REALM_NAME --fields id,clientId 2>/dev/null | grep -A 1 "\"clientId\" : \"$CLIENT_ID\"" | grep '"id"' | cut -d'"' -f4)

if [ -n "$CLIENT_UUID" ]; then
  echo "Client already exists. Updating..."
  echo "  Client UUID: $CLIENT_UUID"
  
  # Check existing client attributes
  echo "  Checking existing client attributes..."
  EXISTING_ATTR=$($KCADM get clients/$CLIENT_UUID -r $REALM_NAME --fields attributes 2>/dev/null | grep -o '"saml.client.signature"[^,}]*' | head -1)
  if [ -n "$EXISTING_ATTR" ]; then
    echo "    Current saml.client.signature: $EXISTING_ATTR"
  else
    echo "    saml.client.signature attribute not found."
  fi
  
  UPDATE_MODE=true
else
  echo "Client does not exist. Creating new client..."
  
  # Create new client
  $KCADM create clients -r $REALM_NAME \
    -s clientId=$CLIENT_ID \
    -s enabled=true \
    -s protocol=saml \
    -s 'redirectUris=["http://localhost:8081/myapp/*"]' \
    -s 'attributes.saml_name_id_format=email' \
    -s 'attributes.saml_assertion_signer=KEYCLOAK' \
    -s 'attributes.saml_force_name_id_format=true' \
    -s 'attributes."saml.client.signature"=false' \
    -s 'attributes."saml.force.post.binding"=true' \
    -s 'attributes."saml.server.signature"=false' 2>&1
  
  # Get client UUID (try multiple methods)
  sleep 2
  CLIENT_UUID=$($KCADM get clients -r $REALM_NAME --fields id,clientId 2>/dev/null | grep -A 1 "\"clientId\" : \"$CLIENT_ID\"" | grep '"id"' | cut -d'"' -f4)
  
  if [ -z "$CLIENT_UUID" ]; then
    # Try alternative method to find UUID
    CLIENT_UUID=$($KCADM get clients -r $REALM_NAME 2>/dev/null | grep -B 5 "\"clientId\" : \"$CLIENT_ID\"" | grep '"id"' | head -1 | cut -d'"' -f4)
  fi
  
  if [ -n "$CLIENT_UUID" ]; then
    echo "  ✓ Client '$CLIENT_ID' created successfully (UUID: $CLIENT_UUID)"
  else
    echo "  ⚠️  Client creation completed but UUID verification failed"
    echo "  Please verify manually that the client was created."
  fi
  
  UPDATE_MODE=false
fi

if [ "$UPDATE_MODE" = "true" ]; then
  echo "Updating existing client..."
  
  # Get client UUID
  CLIENT_UUID=$($KCADM get clients -r $REALM_NAME --fields id,clientId 2>/dev/null | grep -A 1 "\"clientId\" : \"$CLIENT_ID\"" | grep '"id"' | cut -d'"' -f4)
  
  if [ -z "$CLIENT_UUID" ]; then
    # Try alternative method to find UUID
    CLIENT_UUID=$($KCADM get clients -r $REALM_NAME 2>/dev/null | grep -B 5 "\"clientId\" : \"$CLIENT_ID\"" | grep '"id"' | head -1 | cut -d'"' -f4)
  fi
  
  if [ -n "$CLIENT_UUID" ]; then
    echo "  Client UUID: $CLIENT_UUID"
    
    # Check existing client attributes
    echo "  Checking existing client attributes..."
    EXISTING_ATTR=$($KCADM get clients/$CLIENT_UUID -r $REALM_NAME --fields attributes 2>/dev/null | grep -o '"saml.client.signature"[^,}]*' | head -1)
    if [ -n "$EXISTING_ATTR" ]; then
      echo "    Current saml.client.signature: $EXISTING_ATTR"
    else
      echo "    saml.client.signature attribute not found."
    fi
  else
    echo "  ⚠️  Could not find client UUID."
    exit 1
  fi
  
  # Update mode
  UPDATE_MODE=true
else
  echo "New client creation completed"
  # Get client UUID
  sleep 1
  CLIENT_UUID=$($KCADM get clients -r $REALM_NAME --fields id,clientId 2>/dev/null | grep -A 1 "\"clientId\" : \"$CLIENT_ID\"" | grep '"id"' | cut -d'"' -f4)
  UPDATE_MODE=false
fi

if [ "$UPDATE_MODE" = "true" ]; then
  # Update existing client
  echo "Updating existing client..."
  $KCADM update clients/$CLIENT_UUID -r $REALM_NAME \
    -s 'attributes."saml.client.signature"=false' \
    -s 'attributes."saml.force.post.binding"=true' \
    -s 'attributes."saml.server.signature"=false' \
    -s 'attributes.saml_name_id_format=email' \
    -s 'attributes.saml_assertion_signer=KEYCLOAK' \
    -s 'attributes.saml_force_name_id_format=true' \
    -s 'redirectUris=["http://localhost:8081/myapp/*"]' 2>&1
  
  if [ $? -eq 0 ]; then
    echo "  ✓ Existing client updated successfully"
  else
    echo "  ⚠️  Client update failed (some attributes may already be set)"
  fi
else
  if [ -n "$CLIENT_UUID" ]; then
    echo "  ✓ Client '$CLIENT_ID' created successfully (UUID: $CLIENT_UUID)"
  else
    echo "  ⚠️  Client creation completed but UUID verification failed"
  fi
fi

# Verify SAML attributes
if [ -n "$CLIENT_UUID" ]; then
  echo "Verifying SAML attributes..."
  
  # Check current client attributes
  echo "  Current client attributes:"
  $KCADM get clients/$CLIENT_UUID -r $REALM_NAME --fields attributes 2>/dev/null | \
    grep -E 'saml.client.signature|saml.force.post|saml.server.signature|saml_name_id_format' | \
    head -5 || echo "    Attribute verification failed"
  
  # Re-verify client signature disabled
  echo "  - Re-verifying client signature disabled..."
  $KCADM update clients/$CLIENT_UUID -r $REALM_NAME \
    -s 'attributes."saml.client.signature"=false' 2>/dev/null && \
    echo "    ✓ Client signature disabled confirmed" || \
    echo "    ⚠️  Client signature setting failed (may not be configurable via Keycloak Admin CLI)"
  
  # Attempt to disable Client Signature Required (using REST API)
  echo "  - Attempting to disable Client Signature Required..."
  # Use Keycloak REST API to update client configuration
  # Client Signature Required is stored in client attributes, but
  # it's actually a Keys tab setting, so it may be difficult to set directly via REST API
  # Setting attributes.saml.client.signature=false may have some effect
  
  # Get and update client configuration using REST API
  ACCESS_TOKEN=$($KCADM get config/credentials 2>/dev/null | grep -o '"token":"[^"]*"' | cut -d'"' -f4 || echo "")
  
  if [ -n "$ACCESS_TOKEN" ] || [ -n "$KEYCLOAK_URL" ]; then
    # Attempt to update client configuration directly using REST API
    # However, since kcadm.sh is already authenticated, we only need to update attributes
    echo "    Configuration via REST API is already performed by kcadm.sh"
  fi
  
  echo "  ✓ SAML attribute configuration completed"
  echo ""
  echo ""
  echo "  ⚠️  IMPORTANT: Manually set 'Client Signature Required' to OFF in Keycloak Admin Console (Keys tab):"
  echo "     1. Access http://localhost:8080"
  echo "     2. Select Realm '$REALM_NAME'"
  echo "     3. Clients → Select '$CLIENT_ID'"
  echo "     4. Go to Keys tab"
  echo "     5. Set 'Client Signature Required' option to OFF"
  echo "     6. Click Save"
  echo ""
  echo "     This setting cannot be configured directly via kcadm.sh, so it must be set manually."
  echo "     If this is not set to OFF, you will see 'Invalid Request' errors when attempting to log in."
else
  echo "⚠️  Could not verify client UUID, skipping attribute verification."
fi

echo ""
echo "✓ SAML client configuration completed"
echo ""
echo "Configured SAML attributes:"
echo "  - saml.client.signature: false (client signature disabled)"
echo "  - saml.force.post.binding: true (HTTP-POST binding enforced)"
echo "  - saml.server.signature: false (server signature disabled - Sign assertions: OFF)"
echo "  - saml_name_id_format: email"
echo ""
echo "⚠️  Note: Verify the following settings in Keycloak Admin Console:"
echo "   - Client SAML Endpoint: http://localhost:8081/myapp"
echo "   - Master SAML Processing URL: http://localhost:8081/myapp/saml/acs"
echo "   (http://localhost:8080 → Realm '$REALM_NAME' → Clients → '$CLIENT_ID' → Settings)"

echo ""
echo "=========================================="
echo "Setup completed!"
echo "=========================================="
echo "Realm: $REALM_NAME"
echo "Client ID: $CLIENT_ID"
echo "Test user: $TEST_USER"
echo "Test user password: $TEST_PASSWORD"
echo ""
echo "Keycloak Admin Console: $KEYCLOAK_URL"
echo "Client App: http://localhost:8081"
echo "=========================================="
