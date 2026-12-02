
const jwt = require('jsonwebtoken');
const env = require('../config/env');
const { getTable } = require('../config/database');

exports.protect = async (req, res, next) => {
  try {
    const authorization = req.headers.authorization || '';

    if (!authorization.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required'
      });
    }

    const token = authorization.slice(7);

    const decoded = jwt.verify(token, env.JWT_SECRET, {
      issuer: 'flow-ai-studio'
    });

    if (!decoded.sub) {
      return res.status(401).json({
        success: false,
        message: 'Invalid authentication token'
      });
    }

    const record = await getTable('USERS').find(decoded.sub);

    if (record.get('Status') !== 'Active') {
      return res.status(403).json({
        success: false,
        message: 'Your account is not active'
      });
    }

    req.user = {
      id: record.id,
      name: record.get('Name'),
      email: record.get('Email'),
      role: record.get('Role')
    };

    next();

  } catch (error) {
    return res.status(401).json({
      success: false,
      message: 'Invalid or expired authentication token'
    });
  }
};

exports.adminOnly = (req, res, next) => {
  if (!req.user || req.user.role !== 'Admin') {
    return res.status(403).json({
      success: false,
      message: 'Administrator access required'
    });
  }

  next();
};
