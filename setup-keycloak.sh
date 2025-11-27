#!/bin/bash

# Keycloak SAML 2.0 Demo 설정 스크립트
# 이 스크립트는 Keycloak에 Realm과 SAML Client를 자동으로 생성합니다.

set -e

KEYCLOAK_URL="${KEYCLOAK_URL:-http://localhost:8080}"
KEYCLOAK_ADMIN="${KEYCLOAK_ADMIN:-admin}"
KEYCLOAK_ADMIN_PASSWORD="${KEYCLOAK_ADMIN_PASSWORD:-admin}"
REALM_NAME="${REALM_NAME:-myrealm}"
CLIENT_ID="${CLIENT_ID:-myapp-saml}"

echo "=========================================="
echo "Keycloak SAML 2.0 Demo 설정"
echo "=========================================="
echo "Keycloak URL: $KEYCLOAK_URL"
echo "Realm: $REALM_NAME"
echo "Client ID: $CLIENT_ID"
echo "=========================================="
echo ""

# Keycloak이 준비될 때까지 대기
echo "Keycloak 서버가 준비될 때까지 대기 중..."
MAX_WAIT=120
WAIT_COUNT=0
until curl -f -s "${KEYCLOAK_URL}/realms/master/.well-known/openid-configuration" > /dev/null 2>&1; do
  if [ $WAIT_COUNT -ge $MAX_WAIT ]; then
    echo "오류: Keycloak이 ${MAX_WAIT}초 내에 준비되지 않았습니다."
    exit 1
  fi
  echo "Keycloak이 아직 준비되지 않았습니다. 5초 후 다시 시도합니다... ($((WAIT_COUNT + 5))/${MAX_WAIT}초)"
  sleep 5
  WAIT_COUNT=$((WAIT_COUNT + 5))
done
echo "Keycloak 서버가 준비되었습니다!"
echo ""

# Keycloak Admin CLI 컨테이너 실행 (또는 로컬에 kcadm.sh가 있는 경우)
if command -v kcadm.sh &> /dev/null; then
  KCADM="kcadm.sh"
else
  # Docker Compose로 실행된 컨테이너 찾기
  KEYCLOAK_CONTAINER=$(docker compose ps --format '{{.Name}}' 2>/dev/null | grep keycloak | head -1)
  if [ -z "$KEYCLOAK_CONTAINER" ]; then
    # 일반 Docker로 실행된 컨테이너 찾기
    KEYCLOAK_CONTAINER=$(docker ps --format '{{.Names}}' | grep keycloak | head -1)
  fi
  
  if [ -n "$KEYCLOAK_CONTAINER" ]; then
    KCADM="docker exec -i $KEYCLOAK_CONTAINER /opt/keycloak/bin/kcadm.sh"
  else
    echo "오류: kcadm.sh를 찾을 수 없고 Keycloak 컨테이너도 실행 중이지 않습니다."
    echo "다음 중 하나를 수행하세요:"
    echo "1. Keycloak 컨테이너를 실행하세요: docker compose up -d keycloak"
    echo "2. 또는 로컬에 Keycloak Admin CLI를 설치하세요"
    exit 1
  fi
fi

# Admin CLI 인증
echo "Keycloak Admin CLI 인증 중..."
$KCADM config credentials \
  --server "$KEYCLOAK_URL" \
  --realm master \
  --user "$KEYCLOAK_ADMIN" \
  --password "$KEYCLOAK_ADMIN_PASSWORD"

# Realm 생성
echo "Realm '$REALM_NAME' 생성 중..."
if $KCADM get realms/$REALM_NAME > /dev/null 2>&1; then
  echo "Realm '$REALM_NAME'가 이미 존재합니다. 업데이트합니다..."
  $KCADM update realms/$REALM_NAME -s enabled=true
else
  $KCADM create realms -s realm=$REALM_NAME -s enabled=true
  echo "Realm '$REALM_NAME'가 생성되었습니다."
fi

# 테스트 사용자 생성
echo "테스트 사용자 생성 중..."
TEST_USER="testuser"
TEST_PASSWORD="test123"

if $KCADM get users -r $REALM_NAME --query username=$TEST_USER 2>/dev/null | grep -q "\"username\" : \"$TEST_USER\""; then
  echo "사용자 '$TEST_USER'가 이미 존재합니다."
else
  USER_ID=$($KCADM create users -r $REALM_NAME -s username=$TEST_USER -s enabled=true -s email=testuser@example.com -i)
  $KCADM set-password -r $REALM_NAME --username $TEST_USER --new-password $TEST_PASSWORD
  echo "사용자 '$TEST_USER'가 생성되었습니다. (비밀번호: $TEST_PASSWORD)"
fi

# SAML Client 생성
echo "SAML Client '$CLIENT_ID' 생성 중..."
if $KCADM get clients -r $REALM_NAME --fields id,clientId 2>/dev/null | grep -q "\"clientId\" : \"$CLIENT_ID\""; then
  echo "Client '$CLIENT_ID'가 이미 존재합니다. 업데이트합니다..."
  CLIENT_UUID=$($KCADM get clients -r $REALM_NAME --fields id,clientId 2>/dev/null | grep -A 1 "\"clientId\" : \"$CLIENT_ID\"" | grep '"id"' | cut -d'"' -f4)
  $KCADM update clients/$CLIENT_UUID -r $REALM_NAME \
    -s enabled=true \
    -s 'redirectUris=["http://localhost:8081/myapp/*"]' \
    -s protocol=saml \
    -s 'attributes.saml_name_id_format=email' \
    -s 'attributes.saml_assertion_signer=KEYCLOAK' \
    -s 'attributes.saml_force_name_id_format=true'
else
  $KCADM create clients -r $REALM_NAME \
    -s clientId=$CLIENT_ID \
    -s enabled=true \
    -s 'redirectUris=["http://localhost:8081/myapp/*"]' \
    -s protocol=saml \
    -s 'attributes.saml_name_id_format=email' \
    -s 'attributes.saml_assertion_signer=KEYCLOAK' \
    -s 'attributes.saml_force_name_id_format=true'
  echo "Client '$CLIENT_ID'가 생성되었습니다."
fi

echo ""
echo "=========================================="
echo "설정 완료!"
echo "=========================================="
echo "Realm: $REALM_NAME"
echo "Client ID: $CLIENT_ID"
echo "테스트 사용자: $TEST_USER"
echo "테스트 사용자 비밀번호: $TEST_PASSWORD"
echo ""
echo "Keycloak 관리 콘솔: $KEYCLOAK_URL"
echo "클라이언트 앱: http://localhost:8081"
echo "=========================================="

