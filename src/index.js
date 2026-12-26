let express = require('express')
let app = express()
let mongoConnect = require('./modals/db')
let patientRouter = require('./controllers/patients/index')
let dashboardRouter = require('./controllers/dashboard/index')
let authRouter = require('./controllers/auth/index')
let userRouter = require('./controllers/users/index')
let applicationsRouter = require('./controllers/application/index')
let patientFormRouter = require('./controllers/patientForm/index')
let patientOrderRouter = require('./controllers/patientOrder/index')
let jobsRouter = require('./controllers/jobs/index')
let doctorsRouter = require('./controllers/doctors/index')
let supportRouter = require('./controllers/support/index')
let stockRouter = require('./controllers/stock/index')
let teleconsultRouter = require('./controllers/teleconsultBooking/index')
let storeRouter = require('./controllers/store/index')
let educationRouter = require('./controllers/education/index')
let dropshippingRouter = require('./controllers/dropshipping/index')
let session = require("express-session")
let cors = require('cors')
const patientOrder = require('./modals/patientOrder')
const patientForm = require('./modals/patientForm')


// mongodb
mongoConnect()
dropshippingRouter.ensureDropshippingUsers()


// middlewares
app.use(express.static('./src/assets'))
app.use(express.urlencoded({ extended: false }))
app.use(express.json())
app.use(session({
  secret: "^*&*(",
  resave: false,
  saveUninitialized: false
}))

app.use(cors({
  origin: '*'
}))


// setting ejs
app.set('view engine', 'ejs')
app.set('views', './src/views')



// routes
app.get('/home', (req, res) => {
    res.render('home')
})
app.get('/contact', (req, res) => {
    res.render('contact')
})
app.post('/contact', (req, res) => {
    const { name, email, mobile, subject, message } = req.body;
    if (!name || !email || !mobile || !subject || !message) {
        return res.status(400).json({ success: false, message: 'All fields are required.' });
    }
    console.log('=== CONTACT US INQUIRY ===', { name, email, mobile, subject });
    return res.json({
        success: true,
        message: 'Thank you for contacting Binupur Seva Research Foundation. We have received your inquiry.'
    });
})
app.use('/patients', patientRouter)
app.use('/', dashboardRouter)
app.use('/auth', authRouter)
app.use('/users', userRouter)
app.use('/applications', applicationsRouter)
app.use('/patientform', patientFormRouter)
app.use('/patientorder', patientOrderRouter)
app.use('/doctors', doctorsRouter)
app.use('/jobs', jobsRouter)
app.use('/support', supportRouter)
app.use('/stock', stockRouter)
app.use('/teleconsult', teleconsultRouter)
app.use('/store', storeRouter)
app.use('/education', educationRouter)
app.use('/dropshipping', dropshippingRouter)

// SpeedBox Tracking Webhook (Push API)
app.post('/speedbox-webhook', async (req, res) => {
  try {
    console.log('=== SPEEDBOX WEBHOOK ===', JSON.stringify(req.body));
    const awb = req.body.awbNumber ? String(req.body.awbNumber).trim() : '';
    const newStatus = String(req.body.status || req.body.statusDescription || '').trim();

    if (!awb || !newStatus) {
      return res.status(200).json({ status: false, message: 'Missing awbNumber or status' });
    }

    const order = await patientOrder.findOneAndUpdate(
      { awb_number: awb },
      { $set: { orderStatus: newStatus } },
      { new: true }
    );

    const patientQuery = order && order.patientId
      ? { $or: [{ _id: order.patientId }, { 'otherStatus.trackingIdStatus': awb }] }
      : { 'otherStatus.trackingIdStatus': awb };

    const updatedPatient = await patientForm.findOneAndUpdate(
      patientQuery,
      { $set: { 'otherStatus.deliveryStatus': newStatus } },
      { new: true }
    );

    if (/^delivered$/i.test(newStatus) && (updatedPatient?._id || order?.patientId)) {
      const targetPatientId = updatedPatient?._id || order.patientId;
      await patientForm.updateOne(
        {
          _id: targetPatientId,
          $or: [{ deliveredDate: null }, { deliveredDate: { $exists: false } }]
        },
        { $set: { deliveredDate: new Date() } }
      );
      const { distributeSingleOrderCommission } = require('./services/singleOrderCommissionService');
      await distributeSingleOrderCommission(targetPatientId);
    }

    return res.status(200).json({ status: true, message: 'Webhook processed' });
  } catch (err) {
    console.error('SpeedBox webhook error:', err);
    return res.status(200).json({ status: false, message: err.message });
  }
});
app.get('/id', (req, res) => {
  res.render('idcard')
})


// {
// orderStatusCode: 5,
// orderStatusEnum: 'INTRANSIT',
// orderStatusDescription: 'In Transit',
// orderSubStatusCode: 0,
// orderSubStatusEnum: 'NOT_APPLICABLE',
// currentLocation: '',
// courierPartnerId: 212,
// remark: 'ArrivedAtCarrierFacility - UnableToContactRecipient - DeliveryAttempted',
// isRvp: false,
// courierPartnerEdd: '2026-02-02T00:00:00.000Z',
// ndrStatusCode: null,
// ndrStatusDescription: null,
// nprStatusCode: null,
// nprStatusDescription: null,
// timestamp: '2026-02-02T08:21:49.000Z',
// creationDate: '2026-02-02T08:22:08.612Z',
// waybill: '366881116033',
// courierPartnerEdd_dateStr: '2026-02-02',
// courierPartnerName: 'ATS (Amazon Transportation Services)',
// edd: '2026-02-02T08:56:37.000Z',
// merchantZone: 'REGIONAL',
// reference: '6974d6ec037825906e7ef12c',
// deliveryOtpSent: null,
// manuallyUpdatedBy: null,
// forwardQCImages: null,
// reverseQCImages: null
//}
//{
// connection: 'upgrade',
// host: 'bsrfindia.com',
// 'content-length': '835',
// accept: 'application/json, text/plain, */*',
// 'content-type': 'application/json',
// 'user-agent': 'axios/1.7.9',
// 'accept-encoding': 'gzip, compress, deflate, br'
//}

app.post('/api/webhooks/proship', async (req, res) => {
  try {
    console.log('--- ProShip Webhook Received ---');
    console.log('Headers:', JSON.stringify(req.headers['content-type']));
    console.log('Full Body:', JSON.stringify(req.body, null, 2));
    console.log('AWB field (waybill):', req.body.waybill);
    console.log('AWB field (awb_number):', req.body.awb_number);
    console.log('AWB field (awb):', req.body.awb);

    // Determine the correct AWB field - adjust based on actual payload
    let awbValue = req.body.waybill || req.body.awb_number || req.body.awb || req.body.tracking_number;

    // Convert to string and trim to avoid type mismatch
    if (awbValue) awbValue = String(awbValue).trim();
    console.log('Resolved AWB value:', awbValue, '| Type:', typeof awbValue);

    if (!awbValue) {
      console.log('ERROR: No AWB number found in webhook payload. Available keys:', Object.keys(req.body));
      return res.json({ success: false, error: 'No AWB number in payload' });
    }

    // Try exact match first, then regex-based search for flexibility
    let order = await patientOrder.findOneAndUpdate({ awb_number: awbValue }, {
      orderStatus: req.body.orderStatusEnum,
      statusDate: req.body.timestamp,
      'courier_id.name': req.body.courierPartnerName,
      'courier_id.parent': req.body.courierPartnerName,
    });

    // If exact match fails, try regex match (handles whitespace/format issues)
    if (!order) {
      console.log('Exact match failed, trying regex search...');
      order = await patientOrder.findOneAndUpdate(
        { awb_number: { $regex: new RegExp('^\\s*' + awbValue + '\\s*$', 'i') } },
        {
          orderStatus: req.body.orderStatusEnum,
          statusDate: req.body.timestamp,
          'courier_id.name': req.body.courierPartnerName,
          'courier_id.parent': req.body.courierPartnerName,
        }
      );
    }

    // Debug: show what AWBs exist in DB if order not found
    if (!order) {
      const recentOrders = await patientOrder.find({}, { awb_number: 1, provider: 1 }).sort({ createdAt: -1 }).limit(10);
      console.log('DEBUG: Recent AWBs in DB:', recentOrders.map(o => ({ awb: o.awb_number, provider: o.provider })));
    }

    let status = req.body.orderStatusDescription
    let deliveryPartner = req.body.courierPartnerName

    let patient;
    if (order) {
      console.log('Order found! Order ID:', order._id, 'PatientId:', order.patientId);
      patient = await patientForm.findOneAndUpdate(
        { _id: order.patientId },
        { 'otherStatus.deliveryStatus': req.body.orderStatusEnum }
      ).select('patientName mobileNumber');
    } else {
      console.log('ERROR: No order found with awb_number:', awbValue);
    }


    console.log('CALL LOGS');
    console.log(status);
    console.log(order);
    console.log(patient);

    if (order && patient) {
      let mainStatus = status.toLowerCase()
      let tmpId;
      let vars = [patient.patientName, order._id, order.awb_number, 'https://www.google.com']
      if (mainStatus.includes('transit')) {
        tmpId = '907900041733412'
      }
      else if (mainStatus.includes('out for delivery')) {
        tmpId = '1444085863745042'
      }
      else if (mainStatus.includes('delivered')) {
        tmpId = '2717556531914471'
        vars = [patient.patientName, order._id]
      }
      else if (mainStatus.includes('dispatch')) {
        tmpId = '2226838111392141'
      }


      const payload = {
        sender: "917417271707",
        to: `+91${patient.mobileNumber}`,
        templateId: tmpId,

        // If template has header
        //   headerVariables: ["https://bol7.com/logo.png"],

        bodyVariables: vars,

        // If template has button
        //   buttonVariables: ["Verify Now"],
      };

      const response = await fetch(
        "https://chat.bol7.com/api/whatsapp/SendTemplate",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
        }
      );
      const data = await response.json();
      console.log("Bol7 Response:", data);

    }
    res.json({ success: true })
  } catch (error) {
    console.log(error);
    res.json({ success: false })
  }
})

app.get('/api/webhooks/proship', (req, res) => {
  res.json({ success: true })
})


// app.post('/api/webhooks/smartship', async (req, res) => {
//   try {
//     console.log('--- SmartShip Webhook Received ---');
//     console.log('Headers:', JSON.stringify(req.headers['content-type']));
//     console.log('Full Body:', JSON.stringify(req.body, null, 2));
//     console.log('AWB field (awbno):', req.body.awbno);
//     console.log('AWB field (awb_number):', req.body.awb_number);
//     console.log('AWB field (awb):', req.body.awb);

//     // Determine the correct AWB field - adjust based on actual payload
//     let awbValue = req.body.awbno || req.body.awb_number || req.body.awb || req.body.tracking_number;
//     let requestOrderId = req.body.request_order_id || req.body.client_order_reference_id;

//     // Convert to string and trim to avoid type mismatch
//     if (awbValue) awbValue = String(awbValue).trim();
//     if (requestOrderId) requestOrderId = String(requestOrderId).trim();

//     console.log('Resolved AWB value:', awbValue, '| Type:', typeof awbValue);
//     console.log('Resolved Request Order ID:', requestOrderId);

//     if (!awbValue && !requestOrderId) {
//       console.log('ERROR: No AWB number or request_order_id found in webhook payload. Available keys:', Object.keys(req.body));
//       return res.json({ success: false, error: 'No AWB number or request_order_id in payload' });
//     }

//     let order = null;

//     if (awbValue) {
//       // Try exact match first
//       order = await patientOrder.findOneAndUpdate({ awb_number: awbValue }, {
//         orderStatus: req.body.status_description,
//         statusDate: req.body.statusUpdateDate,
//         // 'courier_id.name': req.body.courierPartnerName,
//         // 'courier_id.parent': req.body.courierPartnerName,
//       });

//       // If exact match fails, try regex match (handles whitespace/format issues)
//       if (!order) {
//         console.log('Exact match failed, trying regex search...');
//         order = await patientOrder.findOneAndUpdate(
//           { awb_number: { $regex: new RegExp('^\\s*' + awbValue + '\\s*$', 'i') } },
//           {
//             orderStatus: req.body.status_description,
//             statusDate: req.body.statusUpdateDate,
//           }
//         );
//       }
//     }

//     // Fallback: search by request_order_id (orderId)
//     if (!order && requestOrderId) {
//       console.log(`Falling back to orderId lookup with request_order_id: ${requestOrderId}`);
//       order = await patientOrder.findOneAndUpdate({ orderId: requestOrderId }, {
//         orderStatus: req.body.status_description,
//         statusDate: req.body.statusUpdateDate,
//         ...(awbValue && { awb_number: awbValue }) // Automatically fill missing awb_number if we get it from webhook
//       });
//     }

//     // Debug: show what AWBs exist in DB if order not found
//     if (!order) {
//       const recentOrders = await patientOrder.find({}, { awb_number: 1, orderId: 1, provider: 1 }).sort({ createdAt: -1 }).limit(10);
//       console.log('DEBUG: Recent AWBs/OrderIDs in DB:', recentOrders.map(o => ({ awb: o.awb_number, orderId: o.orderId, provider: o.provider })));
//     }

//     let status = req.body.status_description
//     // let deliveryPartner = req.body.courierPartnerName

//     let patient;
//     if (order) {
//       console.log('Order found! Order ID:', order._id, 'PatientId:', order.patientId);
//       patient = await patientForm.findOneAndUpdate(
//         { _id: order.patientId },
//         { 'otherStatus.deliveryStatus': req.body.status_description }
//       ).select('patientName mobileNumber');
//     } else {
//       console.log('ERROR: No order found with awb_number:', awbValue);
//     }


//     console.log('CALL LOGS');
//     console.log(status);
//     console.log(order);
//     console.log(patient);

//     if (order && patient) {
//       let mainStatus = status.toLowerCase()
//       let tmpId;
//       let vars = [patient.patientName, order._id, order.awb_number, 'https://www.google.com']
//       if (mainStatus.includes('transit')) {
//         tmpId = '907900041733412'
//       }
//       else if (mainStatus.includes('out for delivery')) {
//         tmpId = '1444085863745042'
//       }
//       else if (mainStatus.includes('delivered')) {
//         tmpId = '2717556531914471'
//         // vars = [patient.patientName, order._id]
//       }
//       else if (mainStatus.includes('dispatch')) {
//         tmpId = '2226838111392141'
//       }
//       else {
//         tmpId = '2226838111392141'
//       }




//       const payload = {
//         sender: "917417271707",
//         to: `+91${patient.mobileNumber}`,
//         templateId: tmpId,

//         // If template has header
//         //   headerVariables: ["https://bol7.com/logo.png"],

//         bodyVariables: vars,

//         // If template has button
//         //   buttonVariables: ["Verify Now"],
//       };

//       console.log(payload);
//       const response = await fetch(
//         "https://chat.bol7.com/api/whatsapp/SendTemplate",
//         {
//           method: "POST",
//           headers: {
//             "Content-Type": "application/json",
//           },
//           body: JSON.stringify(payload),
//         }
//       );
//       const data = await response.json();
//       console.log("Bol7 Response:", data);

//     }
//     res.json({
//       "data": {
//         "message": {
//           "success": true,
//           "description": "response message"
//         }
//       }
//     })
//   } catch (error) {
//     console.log(error);
//     res.json({ success: false })
//   }
// })


app.post('/api/webhooks/smartship', async (req, res) => {
  try {
    console.log('--- SmartShip Webhook Received ---');
    console.log('Body:', JSON.stringify(req.body, null, 2));

    let awbValue =
      req.body.awbno ||
      req.body.awb_number ||
      req.body.awb ||
      req.body.tracking_number;

    let requestOrderId =
      req.body.request_order_id ||
      req.body.client_order_reference_id;

    if (awbValue) awbValue = String(awbValue).trim();
    if (requestOrderId) requestOrderId = String(requestOrderId).trim();

    if (!awbValue && !requestOrderId) {
      return res.json({
        success: false,
        error: 'No AWB or request_order_id',
      });
    }

    let order = null;

    // 🔍 Find order by AWB
    if (awbValue) {
      order = await patientOrder.findOneAndUpdate(
        { awb_number: awbValue },
        {
          orderStatus: req.body.status_description,
          statusDate: req.body.statusUpdateDate,
        }
      );

      // fallback regex
      if (!order) {
        order = await patientOrder.findOneAndUpdate(
          {
            awb_number: {
              $regex: new RegExp(`^\\s*${awbValue}\\s*$`, 'i'),
            },
          },
          {
            orderStatus: req.body.status_description,
            statusDate: req.body.statusUpdateDate,
          }
        );
      }
    }

    // 🔁 fallback using orderId
    if (!order && requestOrderId) {
      order = await patientOrder.findOneAndUpdate(
        { orderId: requestOrderId },
        {
          orderStatus: req.body.status_description,
          statusDate: req.body.statusUpdateDate,
          ...(awbValue && { awb_number: awbValue }),
        }
      );
    }

    if (!order) {
      console.log('❌ Order not found');
      return res.json({ success: false });
    }

    // 👤 Fetch patient
    const patient = await patientForm
      .findOneAndUpdate(
        { _id: order.patientId },
        {
          'otherStatus.deliveryStatus': req.body.status_description,
        }
      )
      .select('patientName mobileNumber');

    if (!patient) {
      console.log('❌ Patient not found');
      return res.json({ success: false });
    }

    const status = (req.body.status_description || '').toLowerCase();

    // 🎯 Template selection
    let templateId = '2226838111392141';

    if (status.includes('transit')) {
      templateId = '907900041733412';
    } else if (status.includes('out for delivery')) {
      templateId = '1444085863745042';
    } else if (status.includes('delivered')) {
      templateId = '2717556531914471';
    } else if (status.includes('dispatch')) {
      templateId = '2226838111392141';
    }

    // 🔥 SAFE VARIABLES (convert everything to string)
    const vars = `${String(patient.patientName || '')}, ${String(order._id || '')}, ${String(order.awb_number || '')}, https://www.smartship.in/tracking/${order.awb_number}`;

    // 📞 Fix phone (remove +)
    const phone = `+91${String(patient.mobileNumber).replace(/\D/g, '')}`;

    const payload = {
      sender: '917417271707',
      to: phone,
      templateId: templateId,
      bodyVariables: vars,
    };

    console.log('📤 Final Payload:', JSON.stringify(payload, null, 2));

    const response = await fetch(
      'https://chat.bol7.com/api/whatsapp/SendTemplate',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      }
    );

    const data = await response.json();

    console.log('📩 Bol7 Response:', data);

    return res.json({
      success: true,
      bol7: data,
    });

  } catch (error) {
    console.error('❌ Webhook Error:', error);
    return res.json({ success: false });
  }
});



app.get("/send", async (req, res) => {
  try {
    const payload = {
      sender: "917417271707",
      to: "+916399663790",
      templateId: "2319899531822263",

      // If template has header
      //   headerVariables: ["https://bol7.com/logo.png"],

      bodyVariables: "Sher Singh",

      // If template has button
      //   buttonVariables: ["Verify Now"],
    };

    const response = await fetch(
      "https://chat.bol7.com/api/whatsapp/SendTemplate",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      }
    );

    const data = await response.json();
    console.log("Bol7 Response:", data);

    res.json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("WhatsApp API Error:", error);
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});


app.get('/anymes', async (req, res) => {
  const payload = {
    sender: '917417271707',
    to: '+918474950220',
    templateId: '2226838111392141',
    // bodyVariables: ['Sher Singh', '1234567890', '1234567890', 'https://www.google.com'],
    bodyVariables: `Sher Singh, 1234567890, 1234567890, https://www.google.com`,
  };

  console.log('📤 Final Payload:', JSON.stringify(payload, null, 2));

  const response = await fetch(
    'https://chat.bol7.com/api/whatsapp/SendTemplate',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    }
  );

  const data = await response.json();

  console.log('📩 Bol7 Response:', data);

  return res.json({
    success: true,
    bol7: data,
  });
})



// listening
app.listen(3200, () => {
  console.log("Listening to the http://localhost:3200");
})