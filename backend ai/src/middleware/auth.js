import jwt from 'jsonwebtoken';
import { config } from '../config.js';

export function verifyToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) {
    return res.status(401).json({ success: false, error: 'Missing token' });
  }
  try {
    const payload = jwt.verify(token, config.jwtSecret);
    // attach user info for downstream use
    req.user = payload;
    next();
  } catch (err) {
    return res.status(401).json({ success: false, error: 'Invalid or expired token' });
  }
}
