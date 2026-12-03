const mongoose = require('mongoose');
const Schema = mongoose.Schema;

const reviewSchema = new Schema({
  userId: {
    type: Schema.Types.ObjectId,
    ref: 'User',                 
    required: true             
  },
  productId: {
    type: Schema.Types.ObjectId, 
    ref: 'Product',          
    required: true             
  },
  orderId: {
    type: Schema.Types.ObjectId,
    ref: 'Order'
  },
  rating: {
    type: Number,
    required: true,
    min: 1,
    max: 5,
    default: 4         
  },
  title: {
    type: String,              
    required: true,            
    trim: true             
  },
  feedback: {
    type: String,         
    required: true,     
    trim: true                  
  },
  verifiedPurchase: {
    type: Boolean,          
    default: false              
  },
  images: [{
    url: {
      type: String,
      required: true
    },
    publicId: {
      type: String,
      required: true
    }
  }],
  votedUsers: [{
    type: Schema.Types.ObjectId,
    ref: 'User'
  }]
}, { timestamps: true });

reviewSchema.index(
  { userId: 1, productId: 1, orderId: 1 },
  { unique: true, partialFilterExpression: { orderId: { $exists: true, $type: 'objectId' } } }
);

// Virtual for getting user details
reviewSchema.virtual('user', {
  ref: 'User',
  localField: 'userId',
  foreignField: '_id',
  justOne: true
});


module.exports = mongoose.model('Review', reviewSchema);