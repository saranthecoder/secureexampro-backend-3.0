const codingAuthService = require("../../services/coding/codingAuthService");

exports.issueToken = async (req, res, next) => {
  try {
    const result = await codingAuthService.issueToken(req.body);
    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
};

exports.refreshToken = async (req, res, next) => {
  try {
    const result = await codingAuthService.refreshToken(req.headers.authorization || "");
    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
};
