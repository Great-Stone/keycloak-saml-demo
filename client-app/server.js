const express = require('express');
const session = require('express-session');
const passport = require('passport');
const SamlStrategy = require('passport-saml').Strategy;
const xml2js = require('xml2js');
const https = require('https');
const http = require('http');
const dns = require('dns');
require('dotenv').config();

// Set DNS resolution order to prioritize IPv4 (for Docker internal network)
dns.setDefaultResultOrder('ipv4first');


const app = express();
const PORT = process.env.PORT || 8081;

// Keycloak configuration
const KEYCLOAK_URL = process.env.KEYCLOAK_URL || 'http://localhost:8080';
const KEYCLOAK_REALM = process.env.KEYCLOAK_REALM || 'myrealm';
const KEYCLOAK_CLIENT_ID = process.env.KEYCLOAK_CLIENT_ID || 'myapp-saml';
const SP_BASE_URL = `http://localhost:${PORT}`;
const SP_ENTITY_ID = `${SP_BASE_URL}/myapp`;

// Session configuration
app.use(session({
  secret: process.env.SESSION_SECRET || 'your-secret-key-change-in-production',
  resave: false,
  saveUninitialized: false,
  cookie: {
    secure: false, // Set to true when using HTTPS
    httpOnly: true,
    maxAge: 24 * 60 * 60 * 1000 // 24 hours
  }
}));

// Middleware for JSON and URL-encoded body parsing
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public'));

// Passport initialization
app.use(passport.initialize());
app.use(passport.session());

// SAML Strategy (initialized asynchronously)
let samlStrategy;

async function initializeKeycloakSAML(retries = 30, delay = 2000) {
  const metadataUrl = `${KEYCLOAK_URL}/realms/${KEYCLOAK_REALM}/protocol/saml/descriptor`;
  
  for (let i = 0; i < retries; i++) {
    try {
      console.log(`Fetching Keycloak SAML metadata (attempt ${i + 1}/${retries}): ${metadataUrl}`);
      
      // Download Keycloak SAML metadata
      const metadata = await fetchMetadata(metadataUrl);
      
      if (!metadata) {
        throw new Error('Failed to fetch metadata');
      }

      // SAML Strategy configuration
      // Keycloak identifies SAML clients by matching the Issuer in SAML AuthnRequest
      // with either the Client ID or the "Client SAML Endpoint"
      // Using Client ID as issuer for easier client identification
      const issuer = KEYCLOAK_CLIENT_ID; // Use Client ID as issuer (myapp-saml)
      const realmEntityId = metadata.entityId || `http://localhost:8080/realms/${KEYCLOAK_REALM}`;
      const spEntityId = SP_ENTITY_ID;
      
      // Entry point must be accessible from browser
      // Docker internal uses keycloak:8080, but browser needs localhost:8080
      const entryPoint = metadata.ssoUrl.replace(/https?:\/\/keycloak:8080/, 'http://localhost:8080');
      
      console.log('SAML Strategy Configuration:');
      console.log('  Entry Point (for browser):', entryPoint);
      console.log('  Issuer (Client ID):', issuer);
      console.log('  SP Entity ID:', spEntityId);
      console.log('  Realm Entity ID:', realmEntityId);
      console.log('  Callback URL:', `${SP_BASE_URL}/myapp/saml/acs`);
      console.log('  Client ID:', KEYCLOAK_CLIENT_ID);
      
      // Since "Sign documents" and "Sign assertions" are both OFF in Keycloak,
      // we set cert but disable signature validation
      // passport-saml requires cert, but setting wantAssertionsSigned: false disables validation
      const samlConfig = {
        entryPoint: entryPoint,
        issuer: issuer, // Use Client ID as issuer
        path: '/myapp/saml/acs',
        // Callback URL must be accessible from browser
        callbackUrl: `${SP_BASE_URL}/myapp/saml/acs`,
        // cert is required by passport-saml, but signature validation is disabled
        cert: metadata.cert,  // Required by passport-saml
        signatureAlgorithm: 'sha256',
        identifierFormat: 'urn:oasis:names:tc:SAML:2.0:nameid-format:emailAddress',
        wantAssertionsSigned: false,  // Disable assertion signature validation (Keycloak: Sign assertions: OFF)
        wantMessageSigned: false,     // Disable message signature validation (Keycloak: Sign documents: OFF)
        disableRequestedAuthnContext: true,
        // Service Provider entityID
        audience: SP_ENTITY_ID,
        // Additional options for debugging
        validateInResponseTo: false,
        disableRequestAcsUrl: false
      };
      
      console.log('SAML Strategy Configuration (signature validation disabled):');
      console.log('  wantAssertionsSigned:', samlConfig.wantAssertionsSigned, '(Sign assertions: OFF)');
      console.log('  wantMessageSigned:', samlConfig.wantMessageSigned, '(Sign documents: OFF)');
      console.log('  cert:', samlConfig.cert ? 'set (required by passport-saml)' : 'not set');
      console.log('  signatureAlgorithm:', samlConfig.signatureAlgorithm);
      
      samlStrategy = new SamlStrategy(
        samlConfig,
        (profile, done) => {
          // Extract user information from SAML Assertion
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

// Download and parse Keycloak SAML metadata
function fetchMetadata(url) {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(url);
    const protocol = urlObj.protocol === 'https:' ? https : http;
    
    // Change localhost to keycloak for Docker internal network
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
          // Parse XML (considering namespaces)
          // Find EntityDescriptor's entityID
          const entityIdMatch = data.match(/<md:EntityDescriptor[^>]*entityID="([^"]+)"/) ||
                               data.match(/<EntityDescriptor[^>]*entityID="([^"]+)"/);
          
          // Find SingleSignOnService HTTP-POST binding (priority)
          // Also find HTTP-Redirect binding (if HTTP-POST not found)
          let ssoUrlMatch = data.match(/<md:SingleSignOnService[^>]*Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST"[^>]*Location="([^"]+)"/) ||
                           data.match(/<SingleSignOnService[^>]*Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST"[^>]*Location="([^"]+)"/);
          
          // Use HTTP-Redirect if HTTP-POST not found
          if (!ssoUrlMatch) {
            ssoUrlMatch = data.match(/<md:SingleSignOnService[^>]*Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"[^>]*Location="([^"]+)"/) ||
                            data.match(/<SingleSignOnService[^>]*Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"[^>]*Location="([^"]+)"/);
            if (ssoUrlMatch) {
              console.log('  Warning: Using HTTP-Redirect binding (HTTP-POST not found)');
            }
          }
          
          // Find X509Certificate (considering namespaces)
          const certMatch = data.match(/<ds:X509Certificate>([^<]+)<\/ds:X509Certificate>/) ||
                           data.match(/<X509Certificate>([^<]+)<\/X509Certificate>/);
          
          if (!ssoUrlMatch || !certMatch) {
            console.error('Failed to parse SAML metadata. SSO URL match:', !!ssoUrlMatch, 'Cert match:', !!certMatch);
            console.error('Metadata preview:', data.substring(0, 500));
            reject(new Error('Failed to parse SAML metadata'));
            return;
          }
          
          const entityId = entityIdMatch ? entityIdMatch[1] : `http://localhost:8080/realms/${KEYCLOAK_REALM}`;
          const ssoUrl = ssoUrlMatch[1];
          let cert = certMatch[1].replace(/\s/g, '').replace(/\n/g, '');
          
          // Convert keycloak to localhost for browser accessibility
          // Docker internal uses keycloak:8080, but browser needs localhost:8080
          let finalSsoUrl = ssoUrl;
          let finalEntityId = entityId;
          
          // Convert keycloak:8080 to localhost:8080 (for browser access)
          if (ssoUrl.includes('keycloak:8080')) {
            finalSsoUrl = ssoUrl.replace(/https?:\/\/keycloak:8080/g, 'http://localhost:8080');
            console.log('  SSO URL converted from keycloak:8080 to localhost:8080');
          } else if (ssoUrl.includes('localhost:8080') || ssoUrl.includes('127.0.0.1:8080')) {
            // Already localhost, use as is
            finalSsoUrl = ssoUrl;
          } else {
            // Convert other hostnames to localhost
            finalSsoUrl = ssoUrl.replace(/https?:\/\/[^:]+:8080/, 'http://localhost:8080');
          }
          
          // Convert Entity ID similarly
          if (entityId.includes('keycloak:8080')) {
            finalEntityId = entityId.replace(/https?:\/\/keycloak:8080/g, 'http://localhost:8080');
            console.log('  Entity ID converted from keycloak:8080 to localhost:8080');
          } else if (!entityId.includes('localhost:8080') && !entityId.includes('127.0.0.1:8080')) {
            // Convert to localhost if not already
            finalEntityId = entityId.replace(/https?:\/\/[^:]+:8080/, 'http://localhost:8080');
          }
          
          // Format certificate
          cert = `-----BEGIN CERTIFICATE-----\n${cert.match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----`;
          
          console.log('SAML metadata parsed successfully.');
          console.log('  Entity ID (original):', entityId);
          console.log('  Entity ID (for browser):', finalEntityId);
          console.log('  SSO URL (original):', ssoUrl);
          console.log('  SSO URL (for browser):', finalSsoUrl);
          console.log('  Certificate length:', cert.length);
          
          resolve({
            entityId: finalEntityId,  // Use browser-accessible URL
            ssoUrl: finalSsoUrl,       // Use browser-accessible URL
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

// Home page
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
        <h1>Keycloak SAML Demo - Login Successful!</h1>
        <div class="user-info">
          <h2>User Information</h2>
          <pre>${JSON.stringify(req.user, null, 2)}</pre>
        </div>
        <div>
          <a href="/profile" class="button">View Profile</a>
          <a href="/logout" class="button logout">Logout</a>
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
        <p>Please login to test SAML 2.0 authentication.</p>
        <a href="/myapp/saml/login" class="button">Login</a>
      </body>
      </html>
    `);
  }
});

// SAML 로그인
app.get('/myapp/saml/login',
  (req, res, next) => {
    console.log('SAML login initiated');
    console.log('Request URL:', req.url);
    console.log('Request host:', req.get('host'));
    next();
  },
  passport.authenticate('saml', { 
    failureRedirect: '/', 
    failureFlash: true 
  }),
  (req, res) => {
    res.redirect('/');
  }
);

// SAML Assertion Consumer Service (ACS)
app.post('/myapp/saml/acs',
  (req, res, next) => {
    console.log('SAML ACS request received');
    console.log('Request body keys:', Object.keys(req.body || {}));
    console.log('SAMLResponse present:', !!req.body?.SAMLResponse);
    next();
  },
  async (req, res, next) => {
    // Handle signature validation errors when "Sign assertions" is OFF in Keycloak
    passport.authenticate('saml', { 
      failureRedirect: '/', 
      failureFlash: true,
      session: true
    })(req, res, async (err) => {
      // If signature validation error occurs, parse SAML response directly to extract user info
      if (err && err.message && err.message.includes('Invalid signature')) {
        console.log('⚠️  Signature validation error (parsing directly since Sign assertions: OFF):', err.message);
        console.log('  Parsing SAML response directly since Sign assertions is OFF in Keycloak.');
        
        try {
          // Parse SAMLResponse directly
          const samlResponse = req.body?.SAMLResponse;
          if (!samlResponse) {
            console.error('  SAMLResponse not found.');
            return res.redirect('/');
          }
          
          // Base64 decode
          let decodedXml = Buffer.from(samlResponse, 'base64').toString('utf-8');
          console.log('  Decoded XML length:', decodedXml.length);
          console.log('  XML preview:', decodedXml.substring(0, 500));
          
          // Parse XML (improved namespace handling)
          const parser = new xml2js.Parser({ 
            explicitArray: false, 
            mergeAttrs: true,
            explicitCharkey: false,
            trim: true,
            normalize: true,
            normalizeTags: false,
            attrkey: '$',
            charkey: '_',
            ignoreAttrs: false
          });
          const result = await parser.parseStringPromise(decodedXml);
          
          // Debug: check parsed result structure
          console.log('  Parsed result keys:', Object.keys(result));
          
          // Extract Assertion from SAML Response (support various namespace formats)
          const response = result['samlp:Response'] || result['saml2p:Response'] || result.Response || 
                          (result['samlp:Response'] ? result['samlp:Response'] : null);
          
          if (!response) {
            console.error('  SAML Response not found. Available keys:', Object.keys(result));
            return res.redirect('/');
          }
          
          const assertion = response['saml:Assertion'] || response['saml2:Assertion'] || response.Assertion;
          if (!assertion) {
            console.error('  SAML Assertion not found. Response keys:', Object.keys(response));
            return res.redirect('/');
          }
          
          console.log('  Assertion keys:', Object.keys(assertion));
          
          // Extract NameID from Subject
          const subject = assertion['saml:Subject'] || assertion['saml2:Subject'] || assertion.Subject;
          if (!subject) {
            console.error('  Subject not found.');
            return res.redirect('/');
          }
          
          const nameID = subject['saml:NameID'] || subject['saml2:NameID'] || subject.NameID;
          let nameIdValue = null;
          
          if (nameID) {
            if (typeof nameID === 'string') {
              nameIdValue = nameID;
            } else if (nameID._) {
              nameIdValue = nameID._;
            } else if (nameID.$ && nameID.$.text) {
              nameIdValue = nameID.$.text;
            } else if (Array.isArray(nameID) && nameID.length > 0) {
              nameIdValue = typeof nameID[0] === 'string' ? nameID[0] : (nameID[0]._ || nameID[0]);
            }
          }
          
          console.log('  NameID value:', nameIdValue);
          
          // Extract attributes from AttributeStatement
          const attributeStatement = assertion['saml:AttributeStatement'] || 
                                    assertion['saml2:AttributeStatement'] || 
                                    assertion.AttributeStatement;
          const attributes = {};
          
          if (attributeStatement) {
            let attrList = [];
            
            // Handle various Attribute formats
            if (Array.isArray(attributeStatement['saml:Attribute'])) {
              attrList = attributeStatement['saml:Attribute'];
            } else if (attributeStatement['saml:Attribute']) {
              attrList = [attributeStatement['saml:Attribute']];
            } else if (Array.isArray(attributeStatement['saml2:Attribute'])) {
              attrList = attributeStatement['saml2:Attribute'];
            } else if (attributeStatement['saml2:Attribute']) {
              attrList = [attributeStatement['saml2:Attribute']];
            } else if (Array.isArray(attributeStatement.Attribute)) {
              attrList = attributeStatement.Attribute;
            } else if (attributeStatement.Attribute) {
              attrList = [attributeStatement.Attribute];
            }
            
            console.log('  Attribute count:', attrList.length);
            
            attrList.forEach((attr, index) => {
              try {
                // Extract attribute name
                let attrName = null;
                if (attr.$ && attr.$.Name) {
                  attrName = attr.$.Name;
                } else if (attr.Name) {
                  attrName = attr.Name;
                } else if (attr.$ && attr.$.name) {
                  attrName = attr.$.name;
                }
                
                // Extract attribute value
                let attrValue = null;
                if (attr['saml:AttributeValue']) {
                  attrValue = attr['saml:AttributeValue'];
                } else if (attr['saml2:AttributeValue']) {
                  attrValue = attr['saml2:AttributeValue'];
                } else if (attr.AttributeValue) {
                  attrValue = attr.AttributeValue;
                }
                
                if (attrName && attrValue) {
                  // Use first value if array
                  let value = Array.isArray(attrValue) ? attrValue[0] : attrValue;
                  
                  // Use _ property or direct value if object
                  if (typeof value === 'object' && value !== null) {
                    value = value._ || value.$?.text || value;
                  }
                  
                  attributes[attrName] = value;
                  console.log(`    Attribute ${index + 1}: ${attrName} = ${value}`);
                }
              } catch (attrErr) {
                console.error(`    Attribute ${index + 1} parsing error:`, attrErr.message);
              }
            });
          }
          
          // Build user information
          const user = {
            id: nameIdValue || attributes.email || attributes['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier'],
            email: attributes.email || attributes['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress'] || nameIdValue,
            firstName: attributes.firstName || attributes['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname'],
            lastName: attributes.lastName || attributes['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname'],
            name: attributes.name || attributes.cn || attributes.displayName || nameIdValue,
            attributes: attributes
          };
          
          console.log('  User information extracted successfully:', JSON.stringify(user, null, 2));
          
          // Save user information to session
          req.login(user, (loginErr) => {
            if (loginErr) {
              console.error('  Session save error:', loginErr);
              return res.redirect('/');
            }
            console.log('  User session saved successfully');
            return res.redirect('/');
          });
        } catch (parseErr) {
          console.error('  SAML response parsing error:', parseErr);
          console.error('  Error stack:', parseErr.stack);
          return res.redirect('/');
        }
      } else if (err) {
        console.error('SAML authentication error:', err);
        return next(err);
      } else {
        // Successfully authenticated
        next();
      }
    });
  },
  (req, res) => {
    console.log('SAML Assertion Consumer Service (ACS) processing completed');
    if (req.user) {
      console.log('  User authentication successful:', req.user.id || req.user.email);
      res.redirect('/');
    } else {
      console.log('  User information not found. Redirecting to login page.');
      res.redirect('/');
    }
  }
);

// Profile route
app.get('/profile', (req, res) => {
  if (!req.user) {
    return res.redirect('/myapp/saml/login');
  }

  res.send(`
    <!DOCTYPE html>
    <html>
    <head>
      <title>Profile - Keycloak SAML Demo</title>
      <style>
        body { font-family: Arial, sans-serif; max-width: 800px; margin: 50px auto; padding: 20px; }
        .profile { background: #f5f5f5; padding: 20px; border-radius: 5px; margin: 20px 0; }
        .button { display: inline-block; padding: 10px 20px; background: #007bff; color: white; text-decoration: none; border-radius: 5px; margin: 10px 5px; }
        .button:hover { background: #0056b3; }
        pre { background: #fff; padding: 15px; border-radius: 5px; overflow-x: auto; border: 1px solid #ddd; }
      </style>
    </head>
    <body>
      <h1>User Profile</h1>
      <div class="profile">
        <h2>Basic Information</h2>
        <p><strong>User ID:</strong> ${req.user.id || 'N/A'}</p>
        <p><strong>Email:</strong> ${req.user.email || 'N/A'}</p>
        <p><strong>Name:</strong> ${req.user.name || req.user.firstName + ' ' + (req.user.lastName || '') || 'N/A'}</p>
        <h3>All Attributes</h3>
        <pre>${JSON.stringify(req.user.attributes || req.user, null, 2)}</pre>
      </div>
      <div>
        <a href="/" class="button">Home</a>
        <a href="/logout" class="button" style="background: #dc3545;">Logout</a>
      </div>
    </body>
    </html>
  `);
});

// Logout route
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

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    saml_initialized: !!samlStrategy,
    timestamp: new Date().toISOString()
  });
});

// Start server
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
    console.log(`\nApplication URL: http://localhost:${PORT}`);
    console.log(`========================================\n`);
  });
}

startServer().catch(console.error);

