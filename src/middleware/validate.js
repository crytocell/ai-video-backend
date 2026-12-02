
function validate(schema, source = 'body') {
  return (req, res, next) => {
    if (!schema || typeof schema.safeParse !== 'function') {
      return res.status(500).json({
        success: false,
        message: 'Invalid validation configuration.'
      });
    }

    const result = schema.safeParse(req[source]);

    if (!result.success) {
      const errors = result.error.issues.map(issue => ({
        field: issue.path.join('.'),
        message: issue.message
      }));

      return res.status(400).json({
        success: false,
        message: 'Please check the submitted information.',
        errors
      });
    }

    req[source] = result.data;
    next();
  };
}

module.exports = validate;
