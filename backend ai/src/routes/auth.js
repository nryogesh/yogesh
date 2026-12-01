import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';

const router = Router();

// Demo credentials – must match frontend defaults
const DEMO_USER = {
  userId: process.env.VITE_DEMO_USER_ID || 'demo',
  password: process.env.VITE_DEMO_PASSWORD || 'Demo@123',
};

router.post('/login', (req, res) => {
  const { userId, password } = req.body || {};
  if (userId === DEMO_USER.userId && password === DEMO_USER.password) {
    const token = jwt.sign({ userId }, config.jwtSecret, { expiresIn: '7d' });
    res.json({ success: true, token });
  } else {
    res.status(401).json({ success: false, error: 'Invalid credentials' });
  }
});

export default router;
