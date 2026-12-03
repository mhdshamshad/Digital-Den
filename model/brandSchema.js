const mongoose = require("mongoose");
const {Schema} = mongoose;


const brandSchema = new Schema({
    brandName:{
        type:String,
        required:true,
        trim: true
    },
    isListed: {
        type: Boolean,
        default: true
    },
    brandOffer:{
        type:Number,
        default:0,
        min: 0,
        max: 100
    },
    image: {
        type: String,
        default: ""
    },
    imagePublicId: {
        type: String,
        default: ""
    },
    isDeleted:{
        type:Boolean,
        default:false
    }
},{timestamps:true});

module.exports = mongoose.model("Brand",brandSchema);


