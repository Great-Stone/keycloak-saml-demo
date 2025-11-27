const express = require('express');
const session = require('express-session');
const passport = require('passport');
const SamlStrategy = require('passport-saml').Strategy;
const fs = require('fs');
const https = require('https');
const http = require('http');
const dns = require('dns');
require('dotenv').config();

// Docker 컨테이너 내부에서 localhost를 keycloak으로 리다이렉트하기 위해 DNS 설정
dns.setDefaultResultOrder('ipv4first');

// HTTP 요청을 가로채서 localhost를 keycloak으로 변경
const originalHttpRequest = http.request;
const originalHttpsRequest = https.request;

function interceptRequest(originalRequest, protocol) {
  return function(options, callback) {
    if (typeof options === 'string') {
      options = new URL(options);
    }
    if (options.hostname === 'localhost' || options.hostname === '127.0.0.1' || options.hostname === '::1') {
      if (options.port === '8080' || options.port === 8080) {
        options.hostname = 'keycloak';
        console.log(`Intercepted ${protocol} request: redirecting localhost:8080 to keycloak:8080`);
      }
    }
    return originalRequest.call(this, options, callback);
  };
}

http.request = interceptRequest(originalHttpRequest, 'http');
https.request = interceptRequest(originalHttpsRequest, 'https');

const app = express();
const PORT = process.env.PORT || 8081;

// Keycloak 설정
const KEYCLOAK_URL = process.env.KEYCLOAK_URL || 'http://localhost:8080';
const KEYCLOAK_REALM = process.env.KEYCLOAK_REALM || 'myrealm';
const KEYCLOAK_CLIENT_ID = process.env.KEYCLOAK_CLIENT_ID || 'myapp-saml';
const SP_BASE_URL = `http://localhost:${PORT}`;
const SP_ENTITY_ID = `${SP_BASE_URL}/myapp`;

// Session 설정
app.use(session({
  secret: process.env.SESSION_SECRET || 'your-secret-key-change-in-production',
  resave: false,
  saveUninitialized: false,
  cookie: {
    secure: false, // HTTPS 사용 시 true로 변경
    httpOnly: true,
    maxAge: 24 * 60 * 60 * 1000 // 24시간
  }
}));

// 정적 파일 및 JSON 파싱
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public'));

// Passport 초기화
app.use(passport.initialize());
app.use(passport.session());

// SAML Strategy 초기화
let samlStrategy;

async function initializeKeycloakSAML(retries = 30, delay = 2000) {
  const metadataUrl = `${KEYCLOAK_URL}/realms/${KEYCLOAK_REALM}/protocol/saml/descriptor`;
  
  for (let i = 0; i < retries; i++) {
    try {
      console.log(`Fetching Keycloak SAML metadata (attempt ${i + 1}/${retries}): ${metadataUrl}`);
      
      // Keycloak SAML 메타데이터 다운로드
      const metadata = await fetchMetadata(metadataUrl);
      
      if (!metadata) {
        throw new Error('Failed to fetch metadata');
      }

      // SAML Strategy 설정
      samlStrategy = new SamlStrategy(
        {
          entryPoint: metadata.ssoUrl,
          issuer: `http://localhost:8080/realms/${KEYCLOAK_REALM}`,
          callbackUrl: `${SP_BASE_URL}/myapp/saml/acs`,
          cert: metadata.cert,
          signatureAlgorithm: 'sha256',
          identifierFormat: 'urn:oasis:names:tc:SAML:2.0:nameid-format:emailAddress',
          wantAssertionsSigned: true,
          wantMessageSigned: false,
          disableRequestedAuthnContext: true
        },
        (profile, done) => {
          // SAML Assertion에서 사용자 정보 추출
          return done(null, {
            id: profile.nameID || profile['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier'],
            email: profile.email || profile['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress'],
            firstName: profile.firstName || profile['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname'],
            lastName: profile.lastName || profile['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname'],
            name: profile.cn || profile.displayName || profile.name,
            attributes: profile
          });
        }
      );

      passport.use('saml', samlStrategy);

      passport.serializeUser((user, done) => {
        done(null, user);
      });

      passport.deserializeUser((user, done) => {
        done(null, user);
      });

      console.log('SAML Strategy initialized successfully');
      return;
    } catch (error) {
      if (i === retries - 1) {
        console.error('Failed to initialize Keycloak SAML after', retries, 'attempts:', error.message);
        console.error('Please ensure Keycloak is running and the realm is created.');
        process.exit(1);
      }
      console.log(`Keycloak not ready yet, retrying in ${delay/1000} seconds...`);
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
}

// Keycloak SAML 메타데이터 다운로드 및 파싱
function fetchMetadata(url) {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(url);
    const protocol = urlObj.protocol === 'https:' ? https : http;
    
    // localhost를 keycloak으로 변경
    if (urlObj.hostname === 'localhost' || urlObj.hostname === '127.0.0.1') {
      urlObj.hostname = 'keycloak';
    }
    
    const options = {
      hostname: urlObj.hostname,
      port: urlObj.port || (urlObj.protocol === 'https:' ? 443 : 80),
      path: urlObj.pathname + urlObj.search,
      method: 'GET'
    };

    const req = protocol.request(options, (res) => {
      let data = '';
      
      res.on('data', (chunk) => {
        data += chunk;
      });
      
      res.on('end', () => {
        try {
          // XML 파싱 (네임스페이스 고려)
          // SingleSignOnService HTTP-POST 바인딩 찾기
          const ssoUrlMatch = data.match(/<md:SingleSignOnService[^>]*Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST"[^>]*Location="([^"]+)"/) ||
                              data.match(/<SingleSignOnService[^>]*Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST"[^>]*Location="([^"]+)"/);
          
          // X509Certificate 찾기 (네임스페이스 고려)
          const certMatch = data.match(/<ds:X509Certificate>([^<]+)<\/ds:X509Certificate>/) ||
                           data.match(/<X509Certificate>([^<]+)<\/X509Certificate>/);
          
          if (!ssoUrlMatch || !certMatch) {
            console.error('Failed to parse SAML metadata. SSO URL match:', !!ssoUrlMatch, 'Cert match:', !!certMatch);
            console.error('Metadata preview:', data.substring(0, 500));
            reject(new Error('Failed to parse SAML metadata'));
            return;
          }
          
          const ssoUrl = ssoUrlMatch[1];
          let cert = certMatch[1].replace(/\s/g, '').replace(/\n/g, '');
          
          // localhost를 keycloak으로 변경
          let finalSsoUrl = ssoUrl;
          if (ssoUrl.includes('localhost:8080') || ssoUrl.includes('127.0.0.1:8080')) {
            finalSsoUrl = ssoUrl.replace(/https?:\/\/(localhost|127\.0\.0\.1):8080/, KEYCLOAK_URL);
          }
          
          // 인증서 포맷팅
          cert = `-----BEGIN CERTIFICATE-----\n${cert.match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----`;
          
          console.log('SAML metadata parsed successfully. SSO URL:', finalSsoUrl);
          
          resolve({
            ssoUrl: finalSsoUrl,
            cert: cert
          });
        } catch (error) {
          console.error('Error parsing SAML metadata:', error);
          reject(error);
        }
      });
    });
    
    req.on('error', (error) => {
      reject(error);
    });
    
    req.end();
  });
}

// 홈 페이지
app.get('/', (req, res) => {
  if (req.user) {
    res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <title>Keycloak SAML Demo - Home</title>
        <style>
          body { font-family: Arial, sans-serif; max-width: 800px; margin: 50px auto; padding: 20px; }
          .user-info { background: #f5f5f5; padding: 20px; border-radius: 5px; margin: 20px 0; }
          .button { display: inline-block; padding: 10px 20px; background: #007bff; color: white; text-decoration: none; border-radius: 5px; margin: 10px 5px; }
          .button:hover { background: #0056b3; }
          .logout { background: #dc3545; }
          .logout:hover { background: #c82333; }
          pre { background: #f5f5f5; padding: 15px; border-radius: 5px; overflow-x: auto; }
        </style>
      </head>
      <body>
        <h1>Keycloak SAML Demo - 로그인 성공!</h1>
        <div class="user-info">
          <h2>사용자 정보</h2>
          <pre>${JSON.stringify(req.user, null, 2)}</pre>
        </div>
        <div>
          <a href="/profile" class="button">프로필 보기</a>
          <a href="/logout" class="button logout">로그아웃</a>
        </div>
      </body>
      </html>
    `);
  } else {
    res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <title>Keycloak SAML Demo</title>
        <style>
          body { font-family: Arial, sans-serif; max-width: 600px; margin: 100px auto; text-align: center; }
          .button { display: inline-block; padding: 15px 30px; background: #007bff; color: white; text-decoration: none; border-radius: 5px; font-size: 18px; }
          .button:hover { background: #0056b3; }
        </style>
      </head>
      <body>
        <h1>Keycloak SAML Demo</h1>
        <p>SAML 2.0 인증을 테스트하기 위해 로그인하세요.</p>
        <a href="/myapp/saml/login" class="button">로그인</a>
      </body>
      </html>
    `);
  }
});

// SAML 로그인
app.get('/myapp/saml/login',
  passport.authenticate('saml', { failureRedirect: '/', failureFlash: true }),
  (req, res) => {
    res.redirect('/');
  }
);

// SAML Assertion Consumer Service (ACS)
app.post('/myapp/saml/acs',
  passport.authenticate('saml', { failureRedirect: '/', failureFlash: true }),
  (req, res) => {
    console.log('SAML authentication successful for user:', req.user.id);
    res.redirect('/');
  }
);

// 프로필 라우트
app.get('/profile', (req, res) => {
  if (!req.user) {
    return res.redirect('/myapp/saml/login');
  }

  res.send(`
    <!DOCTYPE html>
    <html>
    <head>
      <title>프로필 - Keycloak SAML Demo</title>
      <style>
        body { font-family: Arial, sans-serif; max-width: 800px; margin: 50px auto; padding: 20px; }
        .profile { background: #f5f5f5; padding: 20px; border-radius: 5px; margin: 20px 0; }
        .button { display: inline-block; padding: 10px 20px; background: #007bff; color: white; text-decoration: none; border-radius: 5px; margin: 10px 5px; }
        .button:hover { background: #0056b3; }
        pre { background: #fff; padding: 15px; border-radius: 5px; overflow-x: auto; border: 1px solid #ddd; }
      </style>
    </head>
    <body>
      <h1>사용자 프로필</h1>
      <div class="profile">
        <h2>기본 정보</h2>
        <p><strong>사용자 ID:</strong> ${req.user.id || 'N/A'}</p>
        <p><strong>이메일:</strong> ${req.user.email || 'N/A'}</p>
        <p><strong>이름:</strong> ${req.user.name || req.user.firstName + ' ' + (req.user.lastName || '') || 'N/A'}</p>
        <h3>모든 속성</h3>
        <pre>${JSON.stringify(req.user.attributes || req.user, null, 2)}</pre>
      </div>
      <div>
        <a href="/" class="button">홈으로</a>
        <a href="/logout" class="button" style="background: #dc3545;">로그아웃</a>
      </div>
    </body>
    </html>
  `);
});

// 로그아웃 라우트
app.get('/logout', (req, res) => {
  req.logout((err) => {
    if (err) {
      console.error('Logout error:', err);
    }
    req.session.destroy(() => {
      res.redirect('/');
    });
  });
});

// Health check
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    saml_initialized: !!samlStrategy,
    timestamp: new Date().toISOString()
  });
});

// 서버 시작
async function startServer() {
  await initializeKeycloakSAML();
  
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`\n========================================`);
    console.log(`Keycloak SAML Demo Server`);
    console.log(`========================================`);
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Keycloak URL: ${KEYCLOAK_URL}`);
    console.log(`Realm: ${KEYCLOAK_REALM}`);
    console.log(`Client ID: ${KEYCLOAK_CLIENT_ID}`);
    console.log(`\n애플리케이션 접속: http://localhost:${PORT}`);
    console.log(`========================================\n`);
  });
}

startServer().catch(console.error);

